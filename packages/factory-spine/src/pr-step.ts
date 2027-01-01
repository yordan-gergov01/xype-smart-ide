import { PULL_FILE, requirePublishedBase } from '#spine/code-host.ts';
import { StageOutputError } from '#spine/errors.ts';
import { evidenceBody, type Evidence } from '#spine/evidence.ts';
import { issueName, type Job, type RiskBand } from '#spine/job.ts';
import { leaksIn, leaksOf } from '#spine/leaks.ts';
import { approvedSpec, digestOf } from '#spine/owner-decisions.ts';
import { hideFolders, hideJira, pullTitle } from '#spine/public-text.ts';
import { blocks, checkAnswers, checkReview, type Finding } from '#spine/review-docs.ts';
import { CONTESTED, contestedText, lensesFor, REFUTE } from '#spine/review-steps.ts';
import { NO_READ_FIRST } from '#spine/reach.ts';
import { required, specItems } from '#spine/stage-docs.ts';
import { firstWord, type FirstLine, type StageOutput } from '#spine/stage-io.ts';
import {
  expectGateHead,
  need,
  READ_FIRST,
  TESTS_DOC,
  type StageContext,
  type Step,
} from '#spine/step-context.ts';
import { protectedPaths } from '#spine/tests-record.ts';
import { DIFF_CUT } from '#spine/worktrees.ts';

/** Every commit the spine pushed or was about to push for the job, one per line. */
const PUSHED = 'pushed';

/** The events a job must have passed since its spec was approved, in this order. */
const PASSED = ['spec.approved', 'build.done', 'gate.passed', 'review.passed', 'risk.assessed'];

function incomplete(what: string): never {
  throw new StageOutputError(`the evidence is not complete: ${what}`);
}

/** Refuses a job whose record does not show every stage passed after the last approval. */
function finished(job: Job): Evidence['job'] {
  const events = job.history.map((entry) => entry.event);
  // A job from before the test writer never had the stage.
  const tested = job.history.some(({ to }) => to === 'tests');
  const passed = tested ? PASSED.toSpliced(1, 0, 'tests.written') : PASSED;
  const at = passed.map((event) => events.lastIndexOf(event));
  if (at.includes(-1) || at.some((index, i) => index < (at[i - 1] ?? 0))) {
    incomplete('the job did not pass every stage in order');
  }
  const { ruleBand, riskBand } = job;
  if (ruleBand === null || riskBand === null) return incomplete('the job has no risk band');
  return { ...job, ruleBand, riskBand };
}

/** A saved document with the word of its first line. */
async function saved(ctx: StageContext, name: string, expect: FirstLine): Promise<StageOutput> {
  const text = await need(ctx, name);
  const word = firstWord(text, expect);
  return word === undefined ? incomplete(`${name} lost its first line`) : { text, word };
}

/**
 * The last round's findings, read again from the saved reviews with the same checks as when
 * they were written: every lens of the band is there and nothing blocking still stands.
 */
async function lastRound(
  ctx: StageContext,
  items: readonly string[],
): Promise<Pick<Evidence, 'lenses' | 'findings' | 'coverage' | 'contested'>> {
  const { reviewRound, ruleBand } = ctx.job;
  const round = `round-${String(reviewRound)}`;
  const lenses = lensesFor(ruleBand, await ctx.changedPaths());
  const findings: Finding[] = [];
  for (const lens of lenses) {
    const review = await saved(ctx, `${round}/review-${lens}.md`, 'verdict');
    findings.push(...checkReview(lens, review, items));
  }
  const open = findings.filter(blocks);
  if (open.length > 0) {
    const refuted = checkAnswers(await saved(ctx, `${round}/${REFUTE}`, 'verdict'), findings);
    if (refuted.length !== open.length) incomplete('a finding still stands');
  }
  const contested = (await ctx.read(CONTESTED)) ?? '';
  if (contestedText(ruleBand, open).some((text) => !contested.includes(text))) {
    incomplete(`${CONTESTED} lacks a security finding`);
  }
  const tests = await need(ctx, `${round}/review-tests.md`);
  // Without a numbered item the tests reviewer was not asked for the section.
  const coverage =
    items.length === 0 ? '' : required('review-tests.md', tests, ['Coverage'])('Coverage');
  return { lenses, findings, coverage, contested };
}

/** The test writer's reason for writing no test; empty when it wrote some or never ran. */
async function whyNoTests(ctx: StageContext): Promise<string> {
  const text = (await ctx.read(TESTS_DOC)) ?? '';
  if (firstWord(text, 'tests') !== 'NONE') return '';
  return required(TESTS_DOC, text, ['Reason'])('Reason');
}

/** What the pull request claims, checked against the job; anything missing fails. */
async function collect(ctx: StageContext): Promise<Omit<Evidence, 'published'>> {
  const head = await expectGateHead(ctx);
  const job = finished(ctx.job);
  const spec = await approvedSpec((name) => ctx.read(name));
  const items = specItems(spec);
  const deep = ctx.base.deepChecksFile === undefined ? 'none' : 'passed';
  const risk = await saved(ctx, 'risk.md', 'band');
  const round = await lastRound(ctx, items);
  const hide = (text: string): string => {
    const clean = hideFolders(text, ctx.privateFolders);
    return typeof job.issue === 'number' ? clean : hideJira(clean);
  };
  return {
    job,
    baseSha: ctx.base.sha,
    head,
    spec: hide(spec),
    specDigest: digestOf(spec),
    items,
    testFiles: await protectedPaths(ctx),
    noTests: hide(await whyNoTests(ctx)),
    ...round,
    findings: round.findings.map((finding) => ({ ...finding, title: hide(finding.title) })),
    coverage: hide(round.coverage),
    contested: hide(round.contested),
    readFirst: hide((await ctx.read(READ_FIRST)) ?? NO_READ_FIRST),
    ruleReasons: hide(await need(ctx, 'rule-band.md')),
    assessed: risk.word as RiskBand,
    riskReasons: hide(required('risk.md', risk.text, ['Reasons'])('Reasons')),
    deepChecks: job.ruleBand === 'low' ? 'low-band' : deep,
    diffCut: (await ctx.diff()).endsWith(DIFF_CUT),
  };
}

/** A sign-in value that would become public; the build looks too, for the builder to fix. */
async function refuseLeaks(ctx: StageContext, text: string): Promise<void> {
  const { added } = await ctx.additions();
  const leaks = new Set([...leaksIn(text), ...leaksOf(added, await ctx.basePaths())]);
  if (leaks.size > 0) {
    throw new StageOutputError(`the pull request would publish ${[...leaks].join(', ')}`);
  }
}

/** The commit's message; a breaking change needs its own line. */
function messageOf(title: string, job: Job): string {
  const breaking = /^[^:]*!:/.test(title) ? 'BREAKING CHANGE: described in the pull request\n' : '';
  return `${title}\n\n${breaking}Refs: ${issueName(job.issue)}\nFactory-Job: ${job.id}\n`;
}

/**
 * Publishes the work: one commit on `factory/<id>`, the pull request, then the evidence
 * status on that commit, so an open pull request is never green with the text of an earlier
 * commit. A step that was cut off starts over and ends in the same place.
 */
export const pr: Step = async (ctx) => {
  const found = await collect(ctx);
  const { job, head, baseSha } = found;
  const named = pullTitle(await need(ctx, 'spec.md'));
  const title = typeof job.issue === 'number' ? named : hideJira(named);
  const sha = await ctx.squash(head, messageOf(title, job));
  const body = evidenceBody({ ...found, published: sha });
  await refuseLeaks(ctx, `${title}\n${body}`);
  await ctx.write('evidence.md', body);
  const { host, signal } = ctx;
  const into = await requirePublishedBase(host, baseSha, signal);
  const known = ((await ctx.read(PUSHED)) ?? '').split('\n').filter((line) => line !== '');
  // Before the push: a run cut off right after it must still know the commit as its own.
  if (!known.includes(sha)) await ctx.write(PUSHED, `${[...known, sha].join('\n')}\n`);
  // Nothing published can be taken back, so whatever changed until now stops it.
  await ctx.expectUntouched();
  await expectGateHead(ctx);
  const branch = `factory/${job.id}`;
  await host.push({ repository: ctx.repository, sha, branch, known }, signal);
  const { number, url } = await host.openPull({ branch, into, title, body }, signal);
  const about = `risk ${job.riskBand}, review round ${String(job.reviewRound)}, evidence ${digestOf(body).slice(0, 16)}`;
  await host.confirmEvidence(sha, about, signal);
  await ctx.write(PULL_FILE, `${JSON.stringify({ number, url, head: sha, into })}\n`);
  ctx.report(`pull request ${url}`);
  return { type: 'pr.opened' };
};
