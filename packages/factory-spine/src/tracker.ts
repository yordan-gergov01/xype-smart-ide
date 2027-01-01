import type { JiraStates } from '#spine/factory-config.ts';

/** A status of a tracker's ticket; its id is the same for everyone, its name may be translated. */
export interface TicketStatus {
  readonly id: string;
  readonly name: string;
}

/** Where a ticket stands. `waits`: nobody has begun, in the tracker's own judgment. */
export interface TicketState extends TicketStatus {
  readonly waits: boolean;
}

/** The moments of a job a project can give a status of its own. */
export type Moment = keyof JiraStates;

export interface TicketLink {
  readonly url: string;
  readonly title: string;
  /** What it leads to is finished. */
  readonly done: boolean;
}

/** Both are ids. */
export interface StatusChange {
  readonly from: string;
  readonly to: string;
}

export interface OwnComment {
  readonly mark: string;
  /** Undefined when it was not written yet, or the answer got lost. */
  readonly id: string | undefined;
}

/**
 * Writes what a ticket shows of its job, as the person who signed in. Every method may be
 * called again after any failure, also when only the answer was lost: it looks first and
 * leaves one comment, one file and one link. `mark` is a random word that is only the job's.
 * All fail with InboundSourceError, also once the ticket was moved to another key; SourceBusyError when it may work later.
 */
export interface TicketBoard {
  /** Undefined when the factory may write in this project; otherwise why it does not. */
  closed(signal: AbortSignal): Promise<string | undefined>;
  /** The statuses a ticket of this project can have. */
  statuses(signal: AbortSignal): Promise<readonly TicketStatus[]>;
  state(ref: string, signal: AbortSignal): Promise<TicketState>;
  /**
   * `elsewhere`: it has neither status, somebody moved it meanwhile. `no-way`: nobody can move
   * it there from here, or not without filling in a form.
   */
  move(
    ref: string,
    way: StatusChange,
    signal: AbortSignal,
  ): Promise<'done' | 'elsewhere' | 'no-way'>;
  /** The job's one comment; `text` holds the mark. Gives its id, to find it the next time. */
  comment(ref: string, own: OwnComment, text: string, signal: AbortSignal): Promise<string>;
  /** A file under a name no other content has. */
  attach(ref: string, name: string, text: string, signal: AbortSignal): Promise<void>;
  /** The job's one link. */
  link(ref: string, mark: string, link: TicketLink, signal: AbortSignal): Promise<void>;
}

/** How the comment begins; `ticket-text.ts` writes it. */
export const COMMENT_START = 'XYPE Factory works on this ticket';
const OWN = new RegExp(`^${COMMENT_START}[^]*xype-mark-[0-9a-f]{32}\\s*$`);

/** What `mark` looks like where people see it. */
export const shownMark = (mark: string): string => `xype-mark-${mark}`;

/** A whole comment of a factory, this one or a colleague's; not one that quotes it. */
export const isFactoryComment = (text: string): boolean => OWN.test(text);
