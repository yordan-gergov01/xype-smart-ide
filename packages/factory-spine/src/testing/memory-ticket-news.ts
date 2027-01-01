import type { TicketNews } from '#spine/ticket-news.ts';

/** In-memory `TicketNews`: knows the changes a test puts into it. */
export class MemoryTicketNews implements TicketNews {
  readonly changes = new Map<string, number>();
  readonly asked: (readonly string[])[] = [];
  down = false;
  /** Takes the question and never answers, until the caller gives up. */
  silent = false;

  latest(
    refs: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, number> | undefined> {
    this.asked.push(refs);
    if (this.silent) {
      return new Promise((done) => {
        signal.addEventListener('abort', () => {
          done(undefined);
        });
      });
    }
    if (this.down || signal.aborted) return Promise.resolve(undefined);
    return Promise.resolve(new Map([...this.changes].filter(([ref]) => refs.includes(ref))));
  }
}
