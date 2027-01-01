import type { FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { MOMENTS, type JiraPlace, type JiraStates } from '#spine/factory-config.ts';
import { printable } from '#spine/printable.ts';
import type { TicketBoard, TicketStatus } from '#spine/tracker.ts';

const WHEN = {
  started: 'work on it has started',
  review: 'its pull request waits for a person',
  finished: 'its job is done',
} as const;

const nameOf = (id: string | undefined, all: readonly TicketStatus[]): string =>
  id === undefined
    ? 'not moved'
    : printable(all.find((status) => status.id === id)?.name ?? 'a status that is gone');

/** One status by its number in the list; an empty answer is none. */
async function askStatus(
  question: string,
  all: readonly TicketStatus[],
  { wiring }: FactoryCommand,
): Promise<string | undefined> {
  const typed = (await wiring.line(question, false)).trim();
  if (typed === '') return undefined;
  const picked = /^[1-9][0-9]{0,3}$/.test(typed) ? all[Number(typed) - 1] : undefined;
  if (picked === undefined) throw new FactoryError('type a number from the list, or nothing');
  return picked.id;
}

/** The project's own statuses for the three moments; shared by everyone who works on it. */
async function askStates(
  command: FactoryCommand,
  now: JiraStates | undefined,
  board: TicketBoard,
): Promise<JiraStates | undefined> {
  const { wiring, out } = command;
  const all = await board.statuses(wiring.signal);
  if (now !== undefined) {
    for (const moment of MOMENTS) out(`When ${WHEN[moment]}: ${nameOf(now[moment], all)}`);
    if (await wiring.confirm('Keep these statuses? [y/N] ')) return now;
  }
  out('The statuses of this project:');
  all.forEach(({ name }, at) => {
    out(`  ${String(at + 1)}. ${printable(name)}`);
  });
  const states: { -readonly [moment in keyof JiraStates]: string } = {};
  for (const moment of MOMENTS) {
    const question = `Number of the status a ticket gets when ${WHEN[moment]} (empty: it is not moved): `;
    const id = await askStatus(question, all, command);
    if (id !== undefined) states[moment] = id;
  }
  return Object.keys(states).length === 0 ? undefined : states;
}

export interface Writing {
  /** This person lets the factory write, in their name. */
  readonly agreed: boolean;
  readonly states: JiraStates | undefined;
}

/** Asks whether the factory may write to the project's tickets, and how it moves them. */
export async function askWriting(
  command: FactoryCommand,
  { project, states }: JiraPlace,
  board: TicketBoard,
): Promise<Writing> {
  const { wiring, out } = command;
  const closed = await board.closed(wiring.signal);
  if (closed !== undefined) {
    out(`The factory writes nothing in ${project}: ${closed}.`);
    return { agreed: false, states };
  }
  [
    'The factory can also keep a ticket up to date about its job: its status, one comment, a',
    'link to the pull request, and the evidence as a file. It writes in your name, and everyone',
    'who sees the ticket sees it. It moves no ticket a person has moved.',
  ].forEach((line) => {
    out(line);
  });
  const question = `May it write to tickets of ${project} in your name? [y/N] `;
  if (!(await wiring.confirm(question))) return { agreed: false, states };
  return { agreed: true, states: await askStates(command, states, board) };
}
