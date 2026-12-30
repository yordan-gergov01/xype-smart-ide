import type { ReactNode } from 'react';

import { hrefOf, type Address } from './address.ts';

import type { GithubLink } from '@/hub/hub.ts';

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
