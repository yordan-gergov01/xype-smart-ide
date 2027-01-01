import { JIRA } from 'xype-config';

import type { OpenedPull } from '#spine/code-host.ts';
import type { Job, Stage } from '#spine/job.ts';
import { COMMENT_START, shownMark, type Moment, type TicketLink } from '#spine/tracker.ts';

/** What a ticket shows of its job. All of it but the file is fixed words, numbers and links. */
export interface TicketView {
  /** Undefined when the job ended without its work: where the ticket goes is a person's call. */
  readonly moment: Moment | undefined;
  readonly comment: string;
  readonly link?: TicketLink;
  /** The text of the pull request, as it was published. */
  readonly file?: { readonly name: string; readonly text: string };
}

export interface TicketFacts {
  readonly mark: string;
  /** GitHub `owner/name`; undefined when the project's origin is elsewhere. */
  readonly repository: string | undefined;
  readonly pull: OpenedPull | undefined;
  readonly evidence: string | undefined;
}

const STANDS: Readonly<Record<Stage, string>> = {
  intake: 'the ticket is looked at',
  spec: 'the spec is being written',
  'spec-approval': 'the spec waits for a person to read and approve it',
  tests: 'the tests are being written',
  build: 'the change is being built',
  gate: 'the checks are due',
  review: 'the change is under review',
  risk: 'the risk is being assessed',
  pr: 'the pull request is being prepared',
  merge: 'the pull request waits for a person to merge it',
  verify: 'merged; the deployed change is still to be checked',
};

const ENDED: Readonly<Record<string, string>> = {
  'verify.passed': 'done, and checked where it is deployed',
  'verify.skipped': 'done; the project has no check after the merge',
  'verify.waived': 'done; a person closed it without the full check after the merge',
  cancel: 'cancelled by a person',
  'intake.rejected': 'refused: this is no work for the factory',
};

function stands({ stage, status, history }: Job): string {
  if (status === 'done' || status === 'rejected') {
    return ENDED[history.at(-1)?.event ?? ''] ?? (status === 'done' ? 'done' : 'ended');
  }
  return status === 'needs-human' ? `it needs a person (${stage})` : STANDS[stage];
}

function momentOf({ stage, status }: Job): Moment | undefined {
  if (status === 'rejected') return undefined;
  if (status === 'done') return 'finished';
  return stage === 'merge' || stage === 'verify' ? 'review' : 'started';
}

/** What the checks said since the spec was last approved. */
function checks({ history }: Job): string | undefined {
  const events = history.map(({ event }) => event);
  const since = events.slice(events.lastIndexOf('spec.approved') + 1);
  const failed = since.filter((event) => event === 'gate.failed').length;
  const last = since.findLast((event) => event === 'gate.failed' || event === 'gate.passed');
  if (last === undefined) return undefined;
  if (last === 'gate.failed') return `failed, ${String(failed)} times so far`;
  return failed === 0 ? 'passed' : `passed, after ${String(failed)} failed`;
}

function fileOf(
  mark: string,
  pull: OpenedPull | undefined,
  text: string | undefined,
): Pick<TicketView, 'file'> {
  if (pull === undefined || text === undefined) return {};
  const name = `${JIRA.evidenceName}${mark.slice(0, 8)}-${pull.head.slice(0, 12)}.md`;
  return { file: { name, text } };
}

export function ticketView(job: Job, facts: TicketFacts): TicketView {
  const { mark, repository, pull, evidence } = facts;
  const moment = momentOf(job);
  // After work was sent back, the file of the last pull request tells of another change.
  const published = moment === 'review' || moment === 'finished' ? pull : undefined;
  const lines: readonly (readonly [string, string | undefined])[] = [
    ['Now', stands(job)],
    ['Checks', checks(job)],
    ['Reviews', job.reviewRound === 0 ? undefined : `round ${String(job.reviewRound)}`],
    ['Risk', job.riskBand ?? job.ruleBand ?? undefined],
    ['Pull request', pull?.url],
  ];
  const where = repository === undefined ? '' : ` in ${repository}`;
  return {
    moment,
    comment: [
      `${COMMENT_START}${where}.`,
      '',
      ...lines.flatMap(([what, said]) => (said === undefined ? [] : [`${what}: ${said}`])),
      '',
      `This comment is kept up to date. ${shownMark(mark)}`,
    ].join('\n'),
    ...(pull !== undefined && {
      link: {
        url: pull.url,
        title: `Pull request ${String(pull.number)}${where}`,
        done: moment === 'finished',
      },
    }),
    ...fileOf(mark, published, evidence),
  };
}
