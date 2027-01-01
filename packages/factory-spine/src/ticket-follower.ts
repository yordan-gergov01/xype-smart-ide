import { JIRA } from 'xype-config';

import { InboundSourceError, SourceBusyError } from '#spine/errors.ts';
import type { JiraStates } from '#spine/factory-config.ts';
import type { InboundReport, InboundSource } from '#spine/inbound.ts';
import type { Issue } from '#spine/issues.ts';
import type { Job } from '#spine/job.ts';
import { digestOf } from '#spine/owner-decisions.ts';
import type { Remembered, TicketMemory } from '#spine/ticket-memory.ts';
import type { TicketView } from '#spine/ticket-text.ts';
import type { TicketBoard } from '#spine/tracker.ts';

/**
 * The ticket's words, by people only. Of the comments the newest few: which of the older ones
 * are read depends on how many there are, the factory's own among them.
 */
export const ticketDigest = ({ title, body, remarks = [] }: Issue): string =>
  digestOf(JSON.stringify([title, body, remarks.slice(-JIRA.comparedComments)]));

export const viewDigest = (view: TicketView): string => digestOf(JSON.stringify(view));

/** A job and what its ticket should show, both as they are now. */
export interface Followed {
  readonly job: Job;
  readonly known: Remembered;
  readonly view: TicketView;
  /** The number of a change the hub told of that nobody has looked at yet. */
  readonly told?: number | undefined;
}

export interface FollowerDeps {
  readonly source: InboundSource;
  /** Undefined when this person did not let the factory write. */
  readonly board: TicketBoard | undefined;
  readonly states: JiraStates;
  readonly memory: TicketMemory;
  readonly say: (line: string) => void;
  readonly signal: AbortSignal;
}

export const isOver = ({ status }: Job): boolean => status === 'done' || status === 'rejected';

/** Nobody can mend it by waiting: a right that is missing, a ticket that is gone. */
const isRefusal = (error: unknown): error is InboundSourceError =>
  error instanceof InboundSourceError && !(error instanceof SourceBusyError);

/**
 * Brings a ticket in step with its job. It compares and sends only the difference, so a cut
 * at any point is mended by doing the same again. A person's move always wins (ADR-0067).
 */
export class TicketFollower {
  readonly #deps: FollowerDeps;

  constructor(deps: FollowerDeps) {
    this.#deps = deps;
  }

  /**
   * False when something was refused. SourceBusyError when it may work later. `now` is asked
   * under the ticket's lock: another command may have moved the job meanwhile.
   */
  follow(id: string, now: () => Promise<Followed | undefined>, again: boolean): Promise<boolean> {
    const { memory, board } = this.#deps;
    return memory.locked(id, async () => {
      const at = await now();
      if (at === undefined) return true;
      const { job, known, view } = at;
      if (!isOver(job) && !(await this.#look(at))) return false;
      const shown = viewDigest(view);
      if (known.shown === shown && !again) return true;
      // Without a yes an open job waits for one; what is over is not told later.
      if (board === undefined && !isOver(job)) return true;
      const whole = board === undefined || (await this.#write(at, board));
      await memory.note(job, { shown, refused: !whole });
      return whole;
    });
  }

  /** Reads the ticket again, and tells what changed; false when it cannot be read any more. */
  async #look({ job, known, told = known.told }: Followed): Promise<boolean> {
    const { source, memory, say, signal } = this.#deps;
    let report: InboundReport;
    try {
      report = await source.read(String(job.issue), signal);
      if (report.ref !== job.issue) {
        throw new InboundSourceError('it has another key now, so the factory leaves it alone');
      }
    } catch (error) {
      if (!isRefusal(error)) throw error;
      if (known.unread !== true) say(error.message);
      await memory.note(job, { unread: true, told });
      return false;
    }
    const read = ticketDigest(report);
    if (known.read !== read) {
      say('its text changed or somebody commented. The job keeps the text you read.');
    }
    const closed = !report.open && !(await this.#closedByUs(report, known));
    if (closed && known.closed !== true) say('somebody closed it. The job is still open.');
    await memory.note(job, { read, closed, unread: false, told });
    return true;
  }

  /** A project can choose a closed status for a pull request that waits. */
  async #closedByUs({ ref }: InboundReport, known: Remembered): Promise<boolean> {
    const { board, signal } = this.#deps;
    if (board === undefined) return false;
    return isOurs((await board.state(ref, signal)).id, known);
  }

  /** False when some of it was refused; the rest stands there all the same. */
  async #write({ job, known, view }: Followed, board: TicketBoard): Promise<boolean> {
    const { memory, say, signal } = this.#deps;
    const why = await board.closed(signal);
    if (why !== undefined) {
      say(`nothing is written there: ${why}.`);
      return true;
    }
    const ref = String(job.issue);
    const { link, file, comment } = view;
    const { mark } = known;
    const steps = [
      () => this.#move(job, known, view, board),
      // Before the link and the file, which show the mark too.
      async () => {
        const own = { mark, id: known.comment };
        await memory.note(job, { comment: await board.comment(ref, own, comment, signal) });
      },
      () => (link === undefined ? undefined : board.link(ref, mark, link, signal)),
      () => (file === undefined ? undefined : board.attach(ref, file.name, file.text, signal)),
    ];
    const refused = new Set<string>();
    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        // Busy: all of it again later. A refusal stays one: the rest may still be allowed.
        if (!isRefusal(error)) throw error;
        refused.add(error.message);
      }
    }
    if (refused.size === 0) say('it shows where the job stands.');
    for (const reason of refused) say(`not all of it could be written: ${reason}`);
    return refused.size === 0;
  }

  async #move(job: Job, known: Remembered, view: TicketView, board: TicketBoard): Promise<void> {
    const { states, memory, say, signal } = this.#deps;
    const wanted = view.moment === undefined ? undefined : states[view.moment];
    if (wanted === undefined) return;
    const ref = String(job.issue);
    const now = await board.state(ref, signal);
    const ours =
      known.status === undefined ? now.waits || isOurs(now.id, known) : isOurs(now.id, known);
    if (now.id !== wanted && !ours) {
      say(MOVED_BY_PERSON);
      return;
    }
    // Saved first: a move whose answer is lost must not look like a person's.
    await memory.note(job, { moving: wanted });
    const moved = await board.move(ref, { from: now.id, to: wanted }, signal);
    // It did not go there: whoever puts it there later is a person.
    await memory.note(job, { moving: undefined, ...(moved === 'done' && { status: wanted }) });
    if (moved === 'elsewhere') say(MOVED_BY_PERSON);
    if (moved === 'no-way') {
      say('its status is left as it is: Jira has no way there from here without a form.');
    }
  }
}

const MOVED_BY_PERSON = 'its status is left as it is: a person moved it.';

const isOurs = (status: string, { status: given, moving }: Remembered): boolean =>
  status === given || status === moving;
