import { HUB } from 'xype-config';

import type { FactoryCommand, FactoryWiring } from '#spine/cli-run.ts';
import { FactoryError, GitError } from '#spine/errors.ts';
import { EventOutbox } from '#spine/event-outbox.ts';
import type { EventSink, SinkTrouble } from '#spine/event-sink.ts';
import type { Env } from '#spine/find-program.ts';
import { gitValue } from '#spine/git.ts';
import { HubClient } from '#spine/hub-client.ts';
import { HubEventSink } from '#spine/hub-event-sink.ts';
import { HubTicketNews } from '#spine/hub-ticket-news.ts';
import { HubReporter } from '#spine/hub-reporter.ts';
import { HubSender } from '#spine/hub-sender.ts';
import { hubSettings } from '#spine/hub-settings.ts';
import { githubRepo } from '#spine/github-repo.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { NO_OBSERVER, type JobObserver } from '#spine/job-observer.ts';
import type { TicketNews } from '#spine/ticket-news.ts';

/** The hub this user reports to, or what is wrong with its variables. */
export type HubAccess =
  | {
      readonly sink: EventSink;
      readonly news: TicketNews;
      /** Hub and client: events saved for one never go to another. */
      readonly account: string;
      readonly address: string;
    }
  | { readonly problem: string };

/** Undefined when no hub is configured. Bad settings never break a command that runs jobs. */
export function hubAccess(env: Env): HubAccess | undefined {
  try {
    const settings = hubSettings(env);
    if (settings === undefined) return undefined;
    const { origin, clientId } = settings;
    // One for both, so that a command signs in once.
    const client = new HubClient(settings);
    return {
      sink: new HubEventSink(client),
      news: new HubTicketNews(client),
      account: `${origin} ${clientId}`,
      address: origin,
    };
  } catch (error) {
    if (error instanceof FactoryError) return { problem: error.message };
    throw error;
  }
}

/** GitHub `owner/name` of the project's origin; undefined for any other place. */
export async function repositoryOf(root: string): Promise<string | undefined> {
  try {
    return githubRepo(await gitValue(root, ['remote', 'get-url', 'origin']));
  } catch (error) {
    if (error instanceof GitError) return undefined;
    throw error;
  }
}

/** Reporting for one command: what the spine tells, and how to end it. */
export interface HubReporting {
  readonly observer: JobObserver;
  finish(): Promise<void>;
}

const NOT_REPORTING: HubReporting = { observer: NO_OBSERVER, finish: () => Promise.resolve() };

/** Reports nothing without a hub, or without a github.com origin to name the project by. */
export async function hubReporting(
  root: string,
  wiring: FactoryWiring | undefined,
): Promise<HubReporting> {
  const hub = wiring?.hub;
  if (wiring === undefined || hub === undefined || 'problem' in hub) return NOT_REPORTING;
  const repository = await repositoryOf(root);
  if (repository === undefined) return NOT_REPORTING;
  const outbox = new EventOutbox(wiring.xypeHome, hub.account);
  const sender = new HubSender({ outbox, sink: hub.sink });
  return {
    observer: new HubReporter({ repository, folder: new JobFolder(root), sender }),
    finish: () => sender.finish(HUB.finishMs),
  };
}

const TROUBLE: Readonly<Record<SinkTrouble, string>> = {
  unreachable: 'the hub gave no usable answer; check XYPE_HUB_URL and XYPE_HUB_CA_FILE',
  busy: 'the hub asked to wait; run this again in a minute',
  'sign-in': 'the hub refused the sign-in; check XYPE_HUB_CLIENT_ID and XYPE_HUB_CLIENT_SECRET',
};

/** `hub`: whether reporting works, and sends what waits. */
export async function hubStatus({ root, wiring, out }: FactoryCommand): Promise<number> {
  const { hub } = wiring;
  if (hub === undefined) {
    out(
      'hub: not set up, nothing is reported. Set XYPE_HUB_URL, XYPE_HUB_CLIENT_ID and ' +
        'XYPE_HUB_CLIENT_SECRET (docs/runbooks/hub-events.md).',
    );
    return 0;
  }
  if ('problem' in hub) {
    out(`hub: nothing is reported: ${hub.problem}`);
    return 1;
  }
  out(`hub: ${hub.address}`);
  const named = (await repositoryOf(root)) !== undefined;
  if (!named) out('this project is not reported: its origin is not a github.com repository');
  const outbox = new EventOutbox(wiring.xypeHome, hub.account);
  const sender = new HubSender({ outbox, sink: hub.sink });
  const { sent, refused, waiting, trouble } = await sender.sync(wiring.signal);
  out(`sent now: ${String(sent)}, refused: ${String(refused)}, waiting: ${String(waiting)}`);
  if (trouble !== undefined) out(TROUBLE[trouble]);
  return trouble === undefined && named ? 0 : 1;
}
