import { REVIEW_LENSES, type ReviewLens } from 'factory-pack';
import { JOBS } from 'xype-config';

import type { ReviewWord } from '#spine/job-observer.ts';
import { type RiskBand } from '#spine/job.ts';
import { approvedSpec } from '#spine/owner-decisions.ts';
import { NO_READ_FIRST, oneLine } from '#spine/reach.ts';
import { blocks, checkAnswers, checkReview, tallies, type Finding } from '#spine/review-docs.ts';
import { higherBand } from '#spine/risk.ts';
import { required, specItems } from '#spine/stage-docs.ts';
import type { FactoryEvent } from '#spine/transitions.ts';
import {
  document,
  empty,
  expectGateHead,
  forgetProblems,
  need,
  OPEN_FINDINGS,
  READ_FIRST,
  TESTS_DOC,
  type StageContext,
  type Step,
} from '#spine/step-context.ts';

export const REFUTE = 'refute.md';
/** Security findings the refuter rejected on the medium or high band, of every round. */
export const CONTESTED = 'contested.md';
const UI_FILE = /\.(?:tsx|jsx|vue|svelte|astro|html?|css|scss|sass|less)$/i;

/** Lenses by the rule band (brief §3.12); on medium the UX lens joins when a screen changed. */
export function lensesFor(
  band: RiskBand | null,
  changed: readonly string[],
): readonly ReviewLens[] {
  if (band === 'high') return REVIEW_LENSES;
  if (band !== 'medium') return ['code', 'tests'];
  const lenses: readonly ReviewLens[] = ['code', 'tests', 'security'];
  return changed.some((path) => UI_FILE.test(path)) ? [...lenses, 'ux'] : lenses;
}

/** The written reviews of a round, and the refuter's answers when `withRefute`. */
export async function reviewInputs(
  ctx: StageContext,
  round: number,
  { withRefute = true, folder = 'review' } = {},
): Promise<Record<string, string>> {
  const inputs: Record<string, string> = {};
  const names = REVIEW_LENSES.map((lens) => `review-${lens}.md`);
  for (const name of withRefute ? [...names, REFUTE] : names) {
    const text = (await ctx.read(`round-${String(round)}/${name}`)) ?? '';
    if (text !== '') inputs[`${folder}/${name}`] = text;
  }
  return inputs;
}

const roundFiles = (round: number): string[] =>
  [...REVIEW_LENSES.map((lens) => `review-${lens}.md`), REFUTE].map(
    (name) => `round-${String(round)}/${name}`,
  );

/** Forgets the reviews of an earlier spec. */
export async function clearReviews(ctx: StageContext): Promise<void> {
  const rounds = Array.from({ length: JOBS.maxReviewRounds }, (_, i) => roundFiles(i + 1)).flat();
  for (const name of [...rounds, CONTESTED]) await empty(ctx, name);
  await forgetProblems(ctx);
}

/**
 * The reviews before this one: of this round when a person sent it round again or an earlier
 * try of it failed, otherwise of the round before. This round's files are then emptied.
 */
async function takePrevious(ctx: StageContext): Promise<Record<string, string>> {
  const { reviewRound } = ctx.job;
  const same = await reviewInputs(ctx, reviewRound, { folder: 'previous' });
  for (const name of roundFiles(reviewRound)) await empty(ctx, name);
  if (Object.keys(same).length > 0 || reviewRound === 1) return same;
  return reviewInputs(ctx, reviewRound - 1, { folder: 'previous' });
}

/** What every judge of the change gets: the approved spec and the change itself. */
export async function changeInputs(ctx: StageContext): Promise<Record<string, string>> {
  return {
    'spec.md': await approvedSpec((name) => ctx.read(name)),
    'changes.diff': await ctx.diff(),
    'changed-files.txt': `${(await ctx.changedPaths()).map(oneLine).join('\n')}\n`,
  };
}

const describe = ({ lens, id, severity, title, body }: Finding): string =>
  `### ${lens} ${id} (${severity}): ${title}\n\n${body}\n`;

/** How each security finding stands in `contested.md`; none on the low band. */
export function contestedText(
  band: RiskBand | null,
  findings: readonly Finding[],
): readonly string[] {
  if (band === 'low') return [];
  return findings.filter((finding) => finding.lens === 'security').map(describe);
}

/**
 * Keeps security findings for the person who merges, for as long as this spec is built. One
 * agent overruling another on security is a person's call from the medium band on.
 */
async function contest(
  ctx: StageContext,
  before: string,
  findings: readonly Finding[],
): Promise<void> {
  if (ctx.job.ruleBand === 'low') return;
  const texts = contestedText(ctx.job.ruleBand, findings);
  const fresh = texts.filter((text) => !before.includes(text));
  await ctx.write(CONTESTED, [before, ...fresh].filter((text) => text !== '').join('\n'));
}

/** Where the round's standing findings send the work: a weak test is its writer's to mend. */
async function verdictOn(ctx: StageContext, standing: readonly Finding[]): Promise<FactoryEvent> {
  if (standing.length === 0) return { type: 'review.passed' };
  const others = standing.filter(({ lens }) => lens !== 'tests');
  await ctx.write(OPEN_FINDINGS, others.map(({ lens, id }) => `${lens} ${id}\n`).join(''));
  return { type: others.length < standing.length ? 'review.tests-weak' : 'review.changes' };
}

export const review: Step = async (ctx) => {
  await expectGateHead(ctx);
  const { reviewRound, ruleBand } = ctx.job;
  const round = `round-${String(reviewRound)}`;
  const previous = await takePrevious(ctx);
  const change = await changeInputs(ctx);
  const inputs = { ...change, 'build.md': await need(ctx, 'build.md'), ...previous };
  const items = specItems(change['spec.md'] ?? '');
  const about = (await ctx.read(TESTS_DOC)) ?? '';
  const found: Finding[] = [];
  const lenses = lensesFor(ruleBand, await ctx.changedPaths());
  for (const lens of lenses) {
    const saveAs = `${round}/review-${lens}.md`;
    const given = lens === 'tests' && about !== '' ? { ...inputs, [TESTS_DOC]: about } : inputs;
    const run = { agent: `reviewer-${lens}`, inputs: given, expect: 'verdict', saveAs } as const;
    const { findings, word } = await document(ctx, run, (out) => ({
      findings: checkReview(lens, out, items),
      word: out.word as ReviewWord,
    }));
    await ctx.reviewed(lens, word);
    found.push(...findings);
  }
  const open = found.filter(blocks);
  if (open.length === 0) {
    await ctx.settled(tallies(lenses, found, []));
    return { type: 'review.passed' };
  }
  const known = (await ctx.read(CONTESTED)) ?? '';
  // Before the refuter: if it fails, a new try of the reviews could miss them.
  await contest(ctx, known, open);
  const reviews = await reviewInputs(ctx, reviewRound, { withRefute: false });
  const saveAs = `${round}/${REFUTE}`;
  const refuted = await document(
    ctx,
    { agent: 'refuter', inputs: { ...change, ...reviews }, expect: 'verdict', saveAs },
    (out) => checkAnswers(out, found),
  );
  await contest(ctx, known, refuted);
  await ctx.settled(tallies(lenses, found, refuted));
  return verdictOn(
    ctx,
    open.filter((finding) => !refuted.includes(finding)),
  );
};

export const risk: Step = async (ctx) => {
  await expectGateHead(ctx);
  const contested = (await ctx.read(CONTESTED)) ?? '';
  const inputs = {
    ...(await changeInputs(ctx)),
    'build.md': await need(ctx, 'build.md'),
    'rule-band.md': await need(ctx, 'rule-band.md'),
    [READ_FIRST]: (await ctx.read(READ_FIRST)) ?? NO_READ_FIRST,
    ...(contested === '' ? {} : { [CONTESTED]: contested }),
  };
  const run = { agent: 'risk-assessor', inputs, expect: 'band', saveAs: 'risk.md' } as const;
  const assessed = await document(ctx, run, (out) => {
    required('risk.md', out.text, ['Reasons']);
    return out.word as RiskBand;
  });
  // The assessor may only raise the band the rules set (ADR-0044).
  const judged = higherBand(ctx.job.ruleBand, contested === '' ? assessed : 'high');
  // A job sent back from its pull request keeps the band it had.
  const band = higherBand(ctx.job.riskBand, judged);
  return { type: 'risk.assessed', band };
};
