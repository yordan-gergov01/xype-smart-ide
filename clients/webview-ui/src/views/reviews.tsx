import type { ChecksCount, LensWork } from '@/hub/reports.ts';
import { Table } from '@/ui/figures.tsx';
import { counted, named, whole } from '@/ui/format.ts';
import { Heads, NOT_COUNTED, Numbers, ofAll, ShareCell } from '@/ui/numbers.tsx';

export function ChecksTable({ checks }: { readonly checks: ChecksCount }) {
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

export function Reviews({ lenses }: { readonly lenses: readonly LensWork[] }) {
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
