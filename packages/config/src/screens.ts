// The values of what a person looks at: the dashboard and the IDE's panel (ADR-0059).

import { SECOND, settings } from './units.ts';

/** The dashboard. */
export const DASHBOARD = /* @__PURE__ */ settings({
  boardRefreshMs: 2 * SECOND,
  /** The hub runs two reports at a time for everyone, so a busy factory must not flood it. */
  reportRefreshMs: 10 * SECOND,
  /** Longer than the hub works on a report (`REPORT_SECONDS`, server/common_lib/tuning.py). */
  answerMs: 15 * SECOND,
  /** With fewer jobs on either side a difference between two periods says nothing. */
  minCompared: 5,
  /** Three of the hub's keep-alives. */
  silenceMs: 45 * SECOND,
  maxRetryAfterSeconds: 300,
  /** A connection that lasted this long starts its waits from the shortest again. */
  steadyMs: 20 * SECOND,
  maxWaitMs: 30 * SECOND,
  /** The first wait after a lost connection and after a failed question; each next is double. */
  followRetryMs: 500,
  askRetryMs: SECOND,
  /**
   * Requests at once from the tab in the IDE. It needs three; a page that asks for more must
   * not use up the person's requests or the IDE's connections.
   */
  maxCalls: 16,
  /** The part of a token's life after which it is renewed. */
  renewAfter: 0.8,
});

/** The Factory panel and the home page of the IDE. */
export const PANEL = /* @__PURE__ */ settings({
  /** How long a message stays in the status bar. */
  messageMs: 5 * SECOND,
  /** Changes on disk this close together are read once. */
  quietMs: 300,
  /** Unfinished jobs shown of another project, and the length of a title. */
  jobsShown: 10,
  maxTitle: 200,
  maxText: 20_000,
  /** What a dialog shows in full; a longer text opens in the editor before the question. */
  dialogChars: 2500,
  dialogLines: 30,
  /** The newest lines of what a run does, on the job's page. */
  activityShown: 200,
  /** The end of a log on a job's page, in lines, and lines that look like trouble. */
  logTail: 40,
  maxTrouble: 20,
  trustedProjects: 50,
  /** A hidden page is unloaded, so nothing is read while nobody looks. */
  homeRefreshMs: 10 * SECOND,
  /** `xype-ai` answers from memory; a person who has just signed in should see it. */
  signInRefreshMs: 2 * SECOND,
  jobsWaitMs: SECOND,
  recentProjects: 8,
});
