import { useCallback, useEffect, useState } from 'react';
import { DASHBOARD } from 'xype-config';

import type { ViewProps } from './view.ts';

import type { Board, BoardColumn, GithubLink, Job, RiskBand, Status } from '@/hub/hub.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import { Answer } from '@/ui/answer.tsx';
import { duration, moment, money, STAGE_NAMES, whole } from '@/ui/format.ts';

const MINUTE_MS = 60_000;

const STATUS_NAMES: Readonly<Record<Status, string>> = {
  active: 'Active',
  'waiting-human': 'Waiting for a person',
  'needs-human': 'Needs a person',
  done: 'Done',
  rejected: 'Rejected',
};

const BAND_NAMES: Readonly<Record<RiskBand, string>> = {
  low: 'Low risk',
  medium: 'Medium risk',
  high: 'High risk',
};

export function BoardView({ hub, changes }: ViewProps) {
  const read = useCallback((signal: AbortSignal) => hub.board(signal), [hub]);
  const answer = useLiveQuery(read, changes, DASHBOARD.boardRefreshMs);
  return (
    <>
      <h1>Board</h1>
      <Answer answer={answer}>{(board) => <Columns board={board} />}</Answer>
    </>
  );
}

function Columns({ board }: { readonly board: Board }) {
  const now = useMinute();
  if (board.columns.every(({ total }) => total === 0)) {
    return (
      <p className="quiet">
        No open jobs. A job appears here when the factory starts working on an issue.
      </p>
    );
  }
  return (
    <div className="board" role="region" aria-label="Open jobs by stage" tabIndex={0}>
      {board.columns.map((column) => (
        <Column key={column.stage} column={column} now={now} />
      ))}
    </div>
  );
}

function Column({ column, now }: { readonly column: BoardColumn; readonly now: number }) {
  const { stage, total, jobs } = column;
  const heading = `stage-${stage}`;
  return (
    <section className={total === 0 ? 'column empty' : 'column'} aria-labelledby={heading}>
      <h2 id={heading}>
        {STAGE_NAMES[stage]} <span className="count">{whole(total)}</span>
      </h2>
      {jobs.length > 0 && (
        <ul>
          {jobs.map((job) => (
            <li key={job.id}>
              <JobCard job={job} now={now} />
            </li>
          ))}
        </ul>
      )}
      {total > jobs.length && (
        <p className="quiet">
          The newest {whole(jobs.length)} of {whole(total)}
        </p>
      )}
    </section>
  );
}

function JobCard({ job, now }: { readonly job: Job; readonly now: number }) {
  const since = Math.max(0, (now - job.updatedAt.getTime()) / 1000);
  return (
    <article className="job">
      <h3>
        <Github link={job.issue}>
          {job.repository} #{job.issue.number}
        </Github>
      </h3>
      <p className={`status ${job.status}`}>{STATUS_NAMES[job.status]}</p>
      <p className="quiet">
        for{' '}
        <time dateTime={job.updatedAt.toISOString()} title={moment(job.updatedAt)}>
          {since < 60 ? 'less than a minute' : duration(since)}
        </time>
      </p>
      <ul className="facts">
        {job.band !== null && <li className={`band ${job.band}`}>{BAND_NAMES[job.band]}</li>}
        {job.reviewRound > 0 && <li>Review round {job.reviewRound}</li>}
        {job.pr !== null && (
          <li>
            <Github link={job.pr}>Pull request #{job.pr.number}</Github>
          </li>
        )}
        <li>Estimated cost {money(job.estimatedCostUsd)}</li>
      </ul>
    </article>
  );
}

function Github({
  link,
  children,
}: {
  readonly link: GithubLink;
  readonly children: React.ReactNode;
}) {
  return (
    <a href={link.url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** The time now, moving once a minute. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, MINUTE_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}
