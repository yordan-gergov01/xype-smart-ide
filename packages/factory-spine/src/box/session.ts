import type { BoxEnding } from '#spine/box/box.ts';
import { INSTALL_TIMEOUT_MS } from '#spine/box/box.ts';
import { ChangeRefusedError } from '#spine/box/changes.ts';
import type { RunOptions } from '#spine/box/container.ts';
import { BUILT_IN, commandWords, INSTALL, type BoxCommand } from '#spine/box/settings.ts';
import { FactoryError } from '#spine/errors.ts';

/** The part of a box one agent's commands need. */
export interface CommandBox {
  run(words: readonly string[], options: RunOptions, signal: AbortSignal): Promise<BoxEnding>;
}

/** Keeps the worktree and the box the same around a command (worktree-sync.ts). */
export interface Sync {
  push(): Promise<void>;
  pull(): Promise<readonly string[]>;
}

export interface SessionOptions {
  readonly box: CommandBox;
  readonly sync: Sync;
  readonly commands: ReadonlyMap<string, BoxCommand>;
  readonly hosts: readonly string[];
  /** Where `install.sh` is in the box. */
  readonly installFile: string;
  /** False when the libraries could not be installed when the box was made. */
  readonly installed: boolean;
}

export interface Answer {
  readonly text: string;
  readonly isError: boolean;
}

/** Under the half hour after which Claude Code gives up on a silent tool. */
const COMMAND_TIMEOUT_MS = 20 * 60_000;
/** Claude Code puts a longer answer into a file the agent may not read. */
const MAX_OUTPUT = 30_000;
const MAX_WORDS = 200;
const MAX_WORD = 4000;
const MAX_NAMED = 30;

const NOT_INSTALLED =
  `Note: install.sh failed when this box was made, so libraries may be missing. Run "${INSTALL}" ` +
  'to see why.\n';

/** An agent's commands in its box, one at a time: ending one ends all that runs there. */
export class BoxSession {
  readonly #options: SessionOptions;
  #last: Promise<unknown> = Promise.resolve();
  #noted = false;

  constructor(options: SessionOptions) {
    this.#options = options;
  }

  /** What the agent can run, one line each. */
  describe(): string {
    const lines = [...BUILT_IN, ...this.#options.commands].map(([name, { run, about, args }]) => {
      const what = about === '' ? run : about;
      return `- ${name}: ${what}${args ? '' : ' (takes no words)'}`;
    });
    return [...lines, `- ${INSTALL}: installs the libraries again, after their list changed`].join(
      '\n',
    );
  }

  get names(): readonly string[] {
    return [...BUILT_IN.keys(), ...this.#options.commands.keys(), INSTALL];
  }

  run(name: string, words: readonly string[], signal: AbortSignal): Promise<Answer> {
    const next = this.#last.then(() => this.#run(name, words, signal));
    this.#last = next.catch(() => undefined);
    return next;
  }

  /** Why this command is not run; undefined when it may be. */
  #refusal(name: string, words: readonly string[]): string | undefined {
    const known = this.#find(name);
    if (known === undefined && name !== INSTALL) return `there is no command "${name}"`;
    if (words.length > 0 && known?.args !== true) return `"${name}" takes no words`;
    const odd = words.some((word) => word.length > MAX_WORD || word.includes('\0'));
    return odd || words.length > MAX_WORDS ? 'too many or too long words' : undefined;
  }

  #find(name: string): BoxCommand | undefined {
    return BUILT_IN.get(name) ?? this.#options.commands.get(name);
  }

  async #run(name: string, words: readonly string[], signal: AbortSignal): Promise<Answer> {
    const why = this.#refusal(name, words);
    if (why !== undefined) return refused(why);
    try {
      return await this.#inStep(this.#find(name), words, signal);
    } catch (error) {
      if (error instanceof FactoryError) return refused(error.message);
      throw error;
    }
  }

  async #inStep(
    command: BoxCommand | undefined,
    words: readonly string[],
    signal: AbortSignal,
  ): Promise<Answer> {
    const { box, sync, hosts, installFile } = this.#options;
    await sync.push();
    const ending =
      command === undefined
        ? await box.run(
            ['sh', installFile],
            { timeoutMs: INSTALL_TIMEOUT_MS, network: hosts },
            signal,
          )
        : await box.run(
            commandWords(command, words),
            { timeoutMs: COMMAND_TIMEOUT_MS, ...(command.network && { network: hosts }) },
            signal,
          );
    return this.#answer(ending, await this.#take());
  }

  /** What became of the command's files, for the agent. */
  async #take(): Promise<{ readonly text: string; readonly refused: boolean }> {
    try {
      const paths = await this.#options.sync.pull();
      if (paths.length === 0) return { text: '', refused: false };
      const more = paths.length > MAX_NAMED ? ` and ${String(paths.length - MAX_NAMED)} more` : '';
      const named = paths.slice(0, MAX_NAMED).map((path) => JSON.stringify(path));
      return { text: `It changed ${named.join(', ')}${more}.\n`, refused: false };
    } catch (error) {
      if (!(error instanceof ChangeRefusedError)) throw error;
      const text = `None of the files it changed were kept: ${error.message}.\n`;
      return { text, refused: true };
    }
  }

  #answer(
    { exitCode, timedOut, aborted, durationMs, log }: BoxEnding,
    files: { readonly text: string; readonly refused: boolean },
  ): Answer {
    const seconds = String(Math.round(durationMs / 1000));
    const stopped = aborted ? 'was stopped' : 'took too long and was ended';
    const how =
      exitCode === null || timedOut
        ? `It ${stopped}`
        : `It ended with exit code ${String(exitCode)}`;
    const cut = log.length > MAX_OUTPUT ? 'The end of its output (the start was cut):' : 'Output:';
    const note = this.#options.installed || this.#noted ? '' : NOT_INSTALLED;
    this.#noted = true;
    const text = `${note}${how} after ${seconds} s.\n${files.text}${cut}\n${log.slice(-MAX_OUTPUT)}`;
    return { text, isError: exitCode !== 0 || files.refused };
  }
}

const refused = (why: string): Answer => ({ text: `Not run: ${why}.`, isError: true });
