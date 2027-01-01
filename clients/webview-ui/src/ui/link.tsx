import type { ReactNode } from 'react';

import { hrefOf, type Address } from './address.ts';

import type { GithubLink, Job } from '@/hub/hub.ts';

interface ToProps {
  readonly address: Partial<Address>;
  readonly current?: boolean;
  readonly children: ReactNode;
}

/** A link to another view of the dashboard. */
export function To({ address, current = false, children }: ToProps) {
  const href = hrefOf(address);
  return (
    <a
      href={href}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        // A new tab or window is the browser's to open.
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        // In the IDE the link alone does nothing: it only scrolls to such an element.
        event.preventDefault();
        window.location.hash = href;
      }}
    >
      {children}
    </a>
  );
}

interface GithubProps {
  readonly link: GithubLink;
  readonly children: ReactNode;
}

export function Github({ link, children }: GithubProps) {
  return (
    <a href={link.url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** A job by its repository and issue, as people write them. */
export function jobName({ repository, issue }: Job): string {
  return `${repository} ${'key' in issue ? issue.key : `#${String(issue.number)}`}`;
}

/** The job's name, as a link where there is an address to go to. */
export function IssueOf({ job }: { readonly job: Job }) {
  const name = jobName(job);
  return 'key' in job.issue ? <>{name}</> : <Github link={job.issue}>{name}</Github>;
}
