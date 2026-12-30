import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import { type ReportProps } from './view.ts';

import type { AgentWork, ChecksCount, Evaluation, JobResults, LensWork, Share } from '@/hub/hub.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import { Answer } from '@/ui/answer.tsx';
import { Bar, Stat, Table } from '@/ui/figures.tsx';
import { counted, duration, lastDays, money, named, percent, whole } from '@/ui/format.ts';
import { PeriodPicker } from '@/ui/period-picker.tsx';

const NOT_COUNTED = 'Not counted';

export function EvaluationView({ hub, changes, days, onDays }: ReportProps) {
  const read = useCallback(
    (signal: AbortSignal) => hub.evaluation(lastDays(days, new Date()), signal),
    [hub, days],
  );
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  return (
    <>
      <header className="report">
        <h1>Evaluation</h1>
        <PeriodPicker days={days} onChange={onDays} />
      </header>
      <p className="quiet">
        The jobs that were merged, refused or cancelled in this period, with all that happened to
        them. There is no total score: every number says what it counts.
      </p>
      <Answer answer={answer}>{(evaluation) => <Report evaluation={evaluation} />}</Answer>
    </>
  );
}

function Report({ evaluation }: { readonly evaluation: Evaluation }) {
  const { jobs, mergedWork, rejectedCostUsd, checks, agents, lenses } = evaluation;
  if (jobs.merged + jobs.rejected === 0) {
    return <p className="quiet">No job ended in this period.</p>;
  }
  return (
    <>
      <dl className="stats">
        <Stat label="Jobs merged" value={whole(jobs.merged)} />
        <Stat
          label="Refused or cancelled"
          value={whole(jobs.rejected)}
          {...(rejectedCostUsd !== null && { note: `${money(rejectedCostUsd)} estimated cost` })}
        />
        {mergedWork !== null && (
          <>
            <Stat
              label="Median cost of a merged job"
              value={money(mergedWork.estimatedCostUsd)}
              note={`${whole(mergedWork.jobs)} of ${whole(jobs.merged)} jobs with a known cost`}
            />
            <Stat label="Median time agents worked" value={duration(mergedWork.agentSeconds)} />
            <Stat label="Median turns of a merged job" value={whole(mergedWork.turns)} />
          </>
        )}
      </dl>
      <JobTable jobs={jobs} />
      <AgentTable agents={agents} />
      <ChecksTable checks={checks} />
      <Reviews lenses={lenses} />
      <NotMeasured />
    </>
  );
}

/** Name, share and meaning; the meaning is the definition of the number. */
function jobRows(jobs: JobResults): readonly (readonly [string, Share, string])[] {
  const { firstTime } = jobs;
  const more = `${counted(jobs.extraBuilds, 'more build')} in all.`;
  return [
    [
      'Spec approved the first time',
      firstTime.spec,
      'Jobs whose first spec a person approved, of those a person decided on.',
    ],
    [
      'Checks passed the first time',
      firstTime.checks,
      'Jobs that left the checks with a pass at the first try, of those that got there. A stop for another reason, such as Docker, counts as not passed.',
    ],
    [
      'Review passed the first time',
      firstTime.review,
      'Jobs whose first try at the review let them go on, of those that got there. A review that could not finish counts as not passed.',
    ],
    ['Built again', jobs.rebuilt, `Jobs with more than one build, of those with any. ${more}`],
    [
      'Stopped for a person',
      jobs.stopped,
      'Jobs that could not go on alone, of all. The approval of the spec and the merge do not count.',
    ],
    [
      'Merged without help',
      jobs.untouched,
      'Merged jobs that no person had to resume, allow more, check again or send back to the spec.',
    ],
    [
      'Not proven after the merge',
      jobs.escaped,
      'Merged jobs whose deployed change did not pass every check in the browser, of those that were checked. An agent wrote the checks, so it can also be a wrong check.',
    ],
  ];
}

function JobTable({ jobs }: { readonly jobs: JobResults }) {
  return (
    <Table title="How the jobs went">
      <thead>
        <tr>
          <th scope="col">Result</th>
          <th scope="col">Jobs</th>
          <th scope="col" className="wide">
            What it counts
          </th>
        </tr>
      </thead>
      <tbody>
        {jobRows(jobs).map(([name, share, meaning]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <ShareCell share={share} />
            <td className="quiet">{meaning}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function ShareCell({ share: { hits, of } }: { readonly share: Share }) {
  if (of === 0) return <td className="quiet">None yet</td>;
  return (
    <td>
      <Bar value={hits} max={of} />
      {`${whole(hits)} of ${whole(of)} (${percent(hits, of)})`}
    </td>
  );
}

const ofAll = ({ hits, of }: Share, none = NOT_COUNTED): string =>
  of === 0 ? none : `${whole(hits)} of ${whole(of)}`;

function Numbers({ values }: { readonly values: readonly string[] }) {
  return values.map((value, index) => (
    // The columns never move.
    <td key={index} className="number">
      {value}
    </td>
  ));
}

function Heads({ first, rest }: { readonly first: string; readonly rest: readonly string[] }) {
  return (
    <thead>
      <tr>
        <th scope="col">{first}</th>
        {rest.map((name) => (
          <th key={name} scope="col" className="number">
            {name}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function AgentTable({ agents }: { readonly agents: readonly AgentWork[] }) {
  if (agents.length === 0) return <p className="quiet">No agent ran in these jobs.</p>;
  const heads = [
    ...['Runs', 'Failed', 'Out of turns or money', 'Repeated itself', 'Complete answers'],
    ...['Median turns', 'Median time', 'Estimated cost'],
  ];
  return (
    <>
      <Table title="Agents">
        <Heads first="Agent" rest={heads} />
        <tbody>
          {agents.map((work) => (
            <tr key={work.agent}>
              <th scope="row">{named(work.agent)}</th>
              <Numbers
                values={[
                  whole(work.runs),
                  whole(work.failed),
                  whole(work.usedUp),
                  ofAll(work.noProgress),
                  ofAll(work.accepted),
                  whole(work.medianTurns),
                  duration(work.medianSeconds),
                  money(work.estimatedCostUsd),
                ]}
              />
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        A failed run ended with an error, whatever the reason; the two columns after it say how many
        of them ran out or repeated themselves. “Repeated itself” are runs the factory stopped for
        making the same call again and again. An answer is complete when the document has every part
        it must have; it says nothing about whether it is right. The builder hands in code and not a
        document, so none is counted for it. Fewer turns are not better by themselves.
      </p>
    </>
  );
}

function ChecksTable({ checks }: { readonly checks: ChecksCount }) {
  const rows = [
    ['Passed', checks.passed],
    ['Failed', checks.failed],
    ['Ran out of time', checks.timedOut],
    ['Stopped before the end', checks.stopped],
  ] as const;
  const all = rows.reduce((sum, [, runs]) => sum + runs, 0);
  if (all === 0) {
    return <p className="quiet">No run of the checks was reported for these jobs.</p>;
  }
  return (
    <>
      <Table title="Runs of the checks">
        <thead>
          <tr>
            <th scope="col">Result</th>
            <th scope="col" className="wide">
              Runs
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, runs]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <ShareCell share={{ hits: runs, of: all }} />
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        Every reported run of the project’s own checks, not only the first of a job. Versions of the
        factory from before 30 December 2026 did not report them.
      </p>
    </>
  );
}

function Reviews({ lenses }: { readonly lenses: readonly LensWork[] }) {
  return (
    <section className="part" aria-labelledby="judged">
      <h2 id="judged">Judged by agents</h2>
      <p className="quiet">
        What reviewers found is their judgement, and so is a rejection: another agent looks at every
        blocker and major finding and may reject it. A rejected finding was not always wrong. The
        findings of a review are known once that agent answered, so some reviews have none here.
      </p>
      {lenses.length === 0 ? (
        <p className="quiet">No review was reported for these jobs.</p>
      ) : (
        <Table title="Reviews">
          <Heads
            first="Reviewer"
            rest={[
              ...['Asked for changes', 'Findings known for', 'Blockers', 'Majors', 'Minors'],
              'Rejected',
            ]}
          />
          <tbody>
            {lenses.map((work) => (
              <tr key={work.lens}>
                <th scope="row">{work.lens === 'ux' ? 'UX' : named(work.lens)}</th>
                <Numbers values={[ofAll(work.changes), ...findingsOf(work)]} />
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

function findingsOf({ findings, changes }: LensWork): readonly string[] {
  if (findings === null) return Array<string>(5).fill(NOT_COUNTED);
  const { reviews, blockers, majors, minors, refuted } = findings;
  const rejected = ofAll({ hits: refuted, of: blockers + majors }, 'None raised');
  const known = counted(reviews, 'review');
  return [
    changes.of === 0 ? known : `${whole(reviews)} of ${whole(changes.of)}`,
    whole(blockers),
    whole(majors),
    whole(minors),
    rejected,
  ];
}

function NotMeasured() {
  return (
    <section className="part" aria-labelledby="not-measured">
      <h2 id="not-measured">Not measured yet</h2>
      <p className="quiet">
        Test coverage, mutation testing, static analysis, architecture violations and regressions:
        the project’s checks only say passed or failed. Defects people report after the merge,
        tickets opened again and problems that keep coming back.
      </p>
    </section>
  );
}
