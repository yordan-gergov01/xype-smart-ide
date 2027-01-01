import { REVIEW_LENSES, type ReviewLens } from 'factory-pack';
import { DOCUMENTS } from 'xype-config';

import type { Job, RiskBand } from '#spine/job.ts';
import { quoted } from '#spine/public-text.ts';
import { oneLine } from '#spine/reach.ts';
import { READ_FIRST, TESTS_DOC } from '#spine/step-context.ts';
import { blocks, untestable, type Finding } from '#spine/review-docs.ts';

/** What the pull request says about how the change was made; every field comes from the job. */
export interface Evidence {
  readonly job: Job & { readonly ruleBand: RiskBand; readonly riskBand: RiskBand };
  readonly baseSha: string;
  /** The commit the gate, the reviewers and the risk assessor saw. */
  readonly head: string;
  /** The commit with the same files that the pull request holds. */
  readonly published: string;
  readonly spec: string;
  /** The sha256 of the text the person approved. */
  readonly specDigest: string;
  /** The spec's numbered criteria and properties (`C1`, `P1`). */
  readonly items: readonly string[];
  /** The test writer's files, as the builder had to take them. */
  readonly testFiles: readonly string[];
  /** Why the test writer wrote no test; empty when it did. */
  readonly noTests: string;
  readonly lenses: readonly ReviewLens[];
  /** The findings of the last review round. */
  readonly findings: readonly Finding[];
  /** The tests reviewer's list of what covers each criterion and property. */
  readonly coverage: string;
  /** Security findings one agent raised and another rejected, for the person. */
  readonly contested: string;
  /** The changed files to read first, by the spine's own count. */
  readonly readFirst: string;
  readonly ruleReasons: string;
  /** The assessor's own band; the final one can only be higher. */
  readonly assessed: RiskBand;
  readonly riskReasons: string;
  readonly deepChecks: 'passed' | 'none' | 'low-band';
  /** The reviewers saw only the first part of the diff. */
  readonly diffCut: boolean;
}

const WHO_DECIDES: Readonly<Record<RiskBand, string>> = {
  low: 'Read this evidence, then merge.',
  medium: 'Read the diff and this evidence, then merge.',
  high: 'The owner reads the diff and this evidence, and alone decides the merge.',
};

const details = (summary: string, body: string): string =>
  `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;

/** The events since the spec was last approved. */
function sinceApproval(job: Job): readonly { readonly event: string; readonly at: string }[] {
  return job.history.slice(job.history.findLastIndex((h) => h.event === 'spec.approved'));
}

function stageTable(evidence: Evidence): string {
  const { job, specDigest, head, lenses, deepChecks, testFiles } = evidence;
  const events = sinceApproval(job);
  const last = (event: string): string => events.findLast((h) => h.event === event)?.at ?? '';
  const failed = events.filter((h) => h.event === 'gate.failed').length;
  const deep = deepChecks === 'passed' ? ', deep checks passed' : '';
  const again = failed === 0 ? '' : `, after ${String(failed)} failed`;
  const rows = [
    ['Spec', `approved by a person (sha256 \`${specDigest.slice(0, 16)}\`)`, 'spec.approved'],
    [
      'Tests',
      `${String(testFiles.length)} files written, changed or removed by the test writer`,
      'tests.written',
    ],
    ['Build', `commit \`${head.slice(0, 12)}\``, 'build.done'],
    ['Gate', `checks passed on a clean checkout${deep}${again}`, 'gate.passed'],
    ['Review', `passed in round ${String(job.reviewRound)}: ${lenses.join(', ')}`, 'review.passed'],
    ['Risk', `**${job.riskBand}** (rules: ${job.ruleBand})`, 'risk.assessed'],
  ];
  return [
    '| Stage | Result | When (UTC) |',
    '|---|---|---|',
    ...rows.map(
      ([stage, result, event = '']) => `| ${stage ?? ''} | ${result ?? ''} | ${last(event)} |`,
    ),
  ].join('\n');
}

/** What the reader must not take for shown: the limits of every check above. */
function unproved(evidence: Evidence): string {
  const { testFiles, coverage, lenses, deepChecks, diffCut } = evidence;
  const skipped = REVIEW_LENSES.filter((lens) => !lenses.includes(lens));
  const lines = [
    'Tests and property tests look for a counterexample. That none was found is not a proof.',
    "The reviews and the risk assessment are models' judgments; the spine checked their form.",
    'Libraries, the compiler or runtime, and the code this change calls are taken as correct.',
  ];
  if (testFiles.length === 0) lines.push('No test was written before the build.');
  const unshown = untestable(coverage);
  if (unshown.length > 0) lines.push(`No test can show ${unshown.join(', ')}: judge it yourself.`);
  if (skipped.length > 0) lines.push(`Not reviewed on this band: ${skipped.join(', ')}.`);
  if (deepChecks === 'none') lines.push('The project has no deep checks.');
  if (deepChecks === 'low-band') lines.push('Deep checks do not run on the low band.');
  if (diffCut)
    lines.push('**The diff was too long: the reviewers were given only its first part.**');
  return lines.map((line) => `- ${line}`).join('\n');
}

function findingLines({ findings, job }: Evidence): string {
  if (findings.length === 0) return 'None.';
  const lines = findings.map((finding) => {
    const answer = blocks(finding) ? 'refuted' : 'not required';
    return `${finding.lens} ${finding.id} (${finding.severity}, ${answer}): ${finding.title}`;
  });
  return quoted(lines.join('\n'), DOCUMENTS.maxPullPart, `round-${String(job.reviewRound)}/`);
}

/** What only a person can settle about security. */
function toDecide({ contested, lenses }: Evidence): string {
  if (contested !== '') {
    return (
      'A security reviewer raised these findings and another agent rejected them. Judge them ' +
      `yourself:\n\n${quoted(contested, DOCUMENTS.maxPullContested, 'contested.md')}`
    );
  }
  return lenses.includes('security')
    ? 'No security finding is contested.'
    : 'No security reviewer looked at this change: its band is low.';
}

/** How the final band came about, when the reasons below argue for a lower one. */
function risk({ job, assessed, contested, ruleReasons, riskReasons }: Evidence): string {
  const raised = job.riskBand !== job.ruleBand && job.riskBand !== assessed;
  const why =
    contested === '' ? 'the job had it before it was sent back' : 'a security finding is contested';
  const note = raised ? ` The final band is ${job.riskBand} because ${why}.` : '';
  return (
    `Rules: ${job.ruleBand}. Assessor: ${assessed}.${note}\n\n` +
    `${quoted(ruleReasons, DOCUMENTS.maxPullPart, 'rule-band.md')}\n\n${quoted(riskReasons, DOCUMENTS.maxPullPart, 'risk.md')}`
  );
}

function checkedParts({ coverage, testFiles, noTests, job }: Evidence): string {
  const file = `round-${String(job.reviewRound)}/review-tests.md`;
  const named =
    coverage === ''
      ? 'The spec numbers no criterion or property, so no list of what covers them was asked for.'
      : `What covers each criterion (C) and property (P), as the tests reviewer names it:\n\n${quoted(coverage, DOCUMENTS.maxPullPart, file)}`;
  if (testFiles.length === 0) {
    if (noTests === '') return named;
    return `${named}\n\nThe test writer wrote no test because:\n\n${quoted(noTests, DOCUMENTS.maxPullPart, TESTS_DOC)}`;
  }
  const files = quoted(testFiles.map(oneLine).join('\n'), DOCUMENTS.maxPullPart, TESTS_DOC);
  return (
    `${named}\n\nWritten, changed or removed by a separate agent from the issue and the spec. It was ` +
    `not given the new code, and the builder could not change these files:\n\n${files}`
  );
}

/** The pull request's body. */
export function evidenceBody(evidence: Evidence): string {
  const { job, baseSha, published } = evidence;
  const parts = [
    // A key says enough to those who may see the ticket; its address names their company.
    typeof job.issue === 'number' ? `Closes #${String(job.issue)}` : `Ticket: ${job.issue}`,
    `Made by the XYPE factory as job \`${job.id}\`. Text in code blocks was written by agents.`,
    `## Before you merge\n\n${WHO_DECIDES[job.riskBand]}\n\n${toDecide(evidence)}`,
    `## Read first\n\nThe spine lists the changed files with a risk rule of their own and those ` +
      'other files use most, from the imports before this change. A file that is not listed ' +
      `is not safe for that reason.\n\n${quoted(evidence.readFirst, DOCUMENTS.maxPullPart, READ_FIRST)}`,
    `This text is about commit \`${published}\` only: that build's files as one commit on ` +
      `\`${baseSha.slice(0, 12)}\`. Nothing was checked for any later commit on this branch.`,
    `## Stages\n\n${stageTable(evidence)}`,
    `## Risk\n\n${risk(evidence)}`,
    `## Checked\n\n${checkedParts(evidence)}`,
    `## Taken without proof\n\n${unproved(evidence)}`,
    `## Findings left open or refuted\n\n${findingLines(evidence)}`,
  ];
  const body = parts.join('\n\n');
  const room = Math.max(0, DOCUMENTS.maxPullBody - body.length);
  return `${body}\n\n${details('The approved spec', quoted(evidence.spec, room, 'spec.md'))}\n`;
}
