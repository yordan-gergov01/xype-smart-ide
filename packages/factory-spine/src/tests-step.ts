import { DocumentRefusedError } from '#spine/errors.ts';
import { causeOf } from '#spine/job-history.ts';
import { leaksOf } from '#spine/leaks.ts';
import { approvedSpec, digestOf } from '#spine/owner-decisions.ts';
import { allCovered } from '#spine/review-docs.ts';
import { clearReviews, REFUTE } from '#spine/review-steps.ts';
import { parts, required, specItems } from '#spine/stage-docs.ts';
import type { StageOutput } from '#spine/stage-io.ts';
import {
  BUILD_PROBLEM,
  BUILT_SPEC,
  DISPUTE,
  document,
  empty,
  forgetAnswer,
  issueInputs,
  TESTS_DOC,
  type StageContext,
  type Step,
} from '#spine/step-context.ts';
import { isTestPath } from '#spine/test-paths.ts';
import { readRecord, writeRecord } from '#spine/tests-record.ts';

const PREVIOUS = 'previous-tests.md';
/** The last answer that came with tests the spine kept; `tests.md` may hold a refused one. */
const ACCEPTED = 'tests-accepted.md';

function refuse(problem: string): never {
  throw new DocumentRefusedError(`the agent's ${TESTS_DOC} ${problem}`);
}

/** A new approved spec starts the branch over; what belongs to the spec before it goes. */
export async function startOver(ctx: StageContext, spec: string): Promise<void> {
  const digest = digestOf(spec);
  if ((await ctx.read(BUILT_SPEC))?.trim() === digest) return;
  await ctx.resetTo(ctx.base.sha);
  await writeRecord(ctx, { tests: ctx.base.sha });
  await ctx.write(BUILD_PROBLEM, '');
  await empty(ctx, TESTS_DOC);
  await empty(ctx, ACCEPTED);
  await empty(ctx, DISPUTE);
  await clearReviews(ctx);
  await ctx.write(BUILT_SPEC, `${digest}\n`);
}

/** The refuter's answers to the tests reviewer; its other answers describe the new code. */
function aboutTests(refuted: string): string {
  if (refuted === '') return '';
  return parts(REFUTE, required(REFUTE, refuted, ['Answers'])('Answers'))
    .filter(({ title }) => /^\W*(?:review(?:er)?[ -])?tests\b/i.test(title))
    .map(({ title, body }) => `### ${title}\n\n${body}\n`)
    .join('\n');
}

/** Why the tests are written again, and what the last ones were; nothing the first time. */
async function whyAgain(ctx: StageContext): Promise<Record<string, string>> {
  const inputs: Record<string, string> = {};
  const add = async (name: string, from: string): Promise<void> => {
    const text = (await ctx.read(from)) ?? '';
    if (text !== '') inputs[name] = text;
  };
  await add(PREVIOUS, ACCEPTED);
  const cause = causeOf(ctx.job);
  if (cause === 'build.disputed') await add(DISPUTE, DISPUTE);
  if (cause === 'review.tests-weak') {
    // Only what was said about the tests: the other reviews are about code it must not know.
    const round = `round-${String(ctx.job.reviewRound)}`;
    await add('review/review-tests.md', `${round}/review-tests.md`);
    const answers = aboutTests((await ctx.read(`${round}/${REFUTE}`)) ?? '');
    if (answers !== '') inputs[`review/${REFUTE}`] = answers;
  }
  return inputs;
}

/** The form of `tests.md`; the files themselves are what counts. */
function checkForm({ text, word }: StageOutput, items: readonly string[], disputed: boolean): void {
  const names = [word === 'NONE' ? 'Reason' : 'Coverage', ...(disputed ? ['Dispute'] : [])];
  const section = required(TESTS_DOC, text, names);
  if (word === 'WRITTEN' && !allCovered(TESTS_DOC, section('Coverage'), items)) {
    refuse('leaves a number without a test; write one, or say UNTESTABLE with the reason');
  }
}

/** Commits what the test writer left on its own branch state: tests, and nothing else. */
async function keepTests(ctx: StageContext, word: string): Promise<void> {
  await ctx.commit('add the tests of the spec', { only: isTestPath });
  const written = (await ctx.changedPaths()).length > 0;
  if (written && word === 'NONE') refuse('says NONE, but there are test files');
  if (!written && word === 'WRITTEN') refuse('says WRITTEN, but no test file is there');
  const leaks = leaksOf((await ctx.additions()).added, await ctx.basePaths());
  if (leaks.length > 0) refuse(`comes with test files that hold ${leaks.join(', ')}`);
}

/**
 * The independent test writer. It always works on the project as it was before the change plus
 * its own earlier tests: a build that is already there is put aside first, so its tests come
 * from the spec and never from the code they judge. Its files then go over that build.
 */
export const tests: Step = async (ctx) => {
  const spec = await approvedSpec((name) => ctx.read(name));
  await startOver(ctx, spec);
  const record = await readRecord(ctx);
  const work = record.work ?? (await ctx.head());
  // Before the reset: a run that is cut off after it still knows where the work is.
  await writeRecord(ctx, { ...record, work });
  await ctx.resetTo(record.tests, { ignored: true });
  // The files of a refused answer went with the reset, so the answer goes too.
  await forgetAnswer(ctx, 'test-writer');
  await ctx.write(TESTS_DOC, (await ctx.read(ACCEPTED)) ?? '');
  const again = await whyAgain(ctx);
  const inputs = { ...(await issueInputs(ctx)), 'spec.md': spec, ...again };
  const run = { agent: 'test-writer', inputs, expect: 'tests', saveAs: TESTS_DOC } as const;
  await document(ctx, run, async (out) => {
    checkForm(out, specItems(spec), Object.hasOwn(again, DISPUTE));
    await keepTests(ctx, out.word);
  });
  const written = await ctx.head();
  if (work !== record.tests) {
    await ctx.resetTo(work);
    // The second range takes back the files the writer dropped since its last answer.
    const keep = [ctx.base.sha, record.tests].map((from) => ({ from, to: written }));
    await ctx.commit('put the new tests over the build', { keep });
  }
  await ctx.write(ACCEPTED, (await ctx.read(TESTS_DOC)) ?? '');
  await writeRecord(ctx, { tests: written, start: await ctx.head() });
  return { type: 'tests.written' };
};
