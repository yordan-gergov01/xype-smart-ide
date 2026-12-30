import { REVIEW_LENSES, type ReviewLens } from 'factory-pack';
import { JOBS } from 'xype-config';

import { DocumentRefusedError } from '#spine/errors.ts';
import {
  blocks,
  checkAnswers,
  checkReview,
  tallies,
  type Finding,
  type LensTally,
} from '#spine/review-docs.ts';
import { REFUTE } from '#spine/review-steps.ts';
import { firstWord, type StageOutput } from '#spine/stage-io.ts';

/** The rounds of a job that are still on disk. */
export interface ReviewTally {
  readonly lenses: readonly LensTally[];
  /** Rounds with a review that breaks its form, or whose findings nobody answered. */
  readonly unread: number;
}

function verdict(text: string): StageOutput {
  const word = firstWord(text, 'verdict');
  if (word === undefined) throw new DocumentRefusedError('a review lost its first line');
  return { text, word };
}

type Reader = (name: string) => Promise<string>;

/** One round, read with the same checks as when its reviews were written. */
async function roundOf(read: Reader): Promise<readonly LensTally[]> {
  const findings: Finding[] = [];
  const lenses: ReviewLens[] = [];
  for (const lens of REVIEW_LENSES) {
    const text = await read(`review-${lens}.md`);
    if (text === '') continue;
    // No items: which test covers what is not counted here.
    findings.push(...checkReview(lens, verdict(text), []));
    lenses.push(lens);
  }
  const answered = findings.some(blocks);
  const refuted = answered ? checkAnswers(verdict(await read(REFUTE)), findings) : [];
  return tallies(lenses, findings, refuted);
}

/**
 * What the reviewers found and the refuter rejected. A retried round and a new spec empty
 * the files of the reviews before them, so this is what is left, not everything there was.
 */
export async function reviewTally(
  read: (name: string) => Promise<string | undefined>,
): Promise<ReviewTally> {
  const lenses: LensTally[] = [];
  let unread = 0;
  for (let round = 1; round <= JOBS.maxReviewRounds; round += 1) {
    try {
      const folder = `round-${String(round)}`;
      lenses.push(...(await roundOf(async (name) => (await read(`${folder}/${name}`)) ?? '')));
    } catch (error) {
      if (!(error instanceof DocumentRefusedError)) throw error;
      unread += 1;
    }
  }
  return { lenses, unread };
}
