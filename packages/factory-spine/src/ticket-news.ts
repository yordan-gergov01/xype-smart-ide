/**
 * Who hears from the tracker that tickets changed: the hub, by webhook, or a fake (ADR-0068).
 * It only hints where to look; silence says nothing, since a webhook can get lost.
 */
export interface TicketNews {
  /**
   * The number of the newest change of each of these tickets that has one: another number than
   * before, and it changed since. Undefined without a usable answer; never throws for that.
   */
  latest(
    refs: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, number> | undefined>;
}
