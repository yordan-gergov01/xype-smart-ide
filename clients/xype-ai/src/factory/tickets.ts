// What `tickets` prints, one line per ticket, for the list a person picks from.

export interface Ticket {
  readonly ref: string;
  readonly priority: string;
  readonly title: string;
}

/** The lines that are tickets: the last one can be a sentence instead. */
export function ticketsIn(lines: readonly string[]): readonly Ticket[] {
  return lines.flatMap((line) => {
    const [ref = '', priority = '', ...title] = line.split('\t');
    if (!/^[A-Z][A-Z0-9_]+-[0-9]+$/.test(ref) || title.length === 0) return [];
    return [{ ref, priority: priority === '-' ? '' : priority, title: title.join(' ') }];
  });
}

/** Errors another sign-in can settle; for the others it would only waste the person's time. */
export const isSignInProblem = (why: string): boolean => /sign-in|signed in|may not see/.test(why);
