import type { BoxSettings } from '#spine/box/settings.ts';

/** How the project wants its box, from the job's base commit, never from a worktree. */
export interface BoxFiles {
  /** The text the image is built from. */
  readonly dockerfile: string;
  /** The shell script that installs the project's libraries. */
  readonly install: string;
  readonly settings: BoxSettings;
}

/** What to put into a new box. */
export interface BoxOrder extends BoxFiles {
  /** Names the project, in which nothing else runs, so what was left can be found. */
  readonly label: string;
  /** The project's repository on this machine; only the two commits leave it. */
  readonly repository: string;
  readonly base: string;
  readonly head: string;
}

/** How something that ran in a box ended. */
export interface BoxEnding {
  /** Null when it was ended instead of ending by itself. */
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  /** The end of what it printed. */
  readonly log: string;
  readonly durationMs: number;
}

export interface BoxScript {
  readonly text: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

/** What starts the box server (server.ts) next to an agent. */
export interface BoxServer {
  /** An absolute path. */
  readonly command: string;
  readonly args: readonly string[];
}

/** One closed container with a copy of the project (ADR-0058). */
export interface Box {
  /** How the install of the libraries went; a build may have broken it. */
  readonly installed: BoxEnding;
  /** The program that lets an agent run commands in this box and keeps `worktree` in step. */
  server(worktree: string): BoxServer;
  /** Runs a shell script in the project, without a network; no process of it survives. */
  script(script: BoxScript, signal: AbortSignal): Promise<BoxEnding>;
  /** Removes the box and all it holds. */
  close(): Promise<void>;
}

/** Makes boxes: Docker, or a fake in tests. Each method fails with `BoxError`. */
export interface Boxes {
  /** Fails, saying what to do, when no box can be made on this machine. */
  ready(signal: AbortSignal): Promise<void>;
  /** `report` hears what takes long. */
  open(order: BoxOrder, report: (line: string) => void, signal: AbortSignal): Promise<Box>;
  /** Removes what a run that was cut off left under this label. */
  sweep(label: string): Promise<void>;
}

/** What a box's log keeps. */
export const MAX_BOX_LOG = 64 * 1024;
/** Installing takes minutes on a slow line, never longer than this. */
export const INSTALL_TIMEOUT_MS = 20 * 60 * 1000;
