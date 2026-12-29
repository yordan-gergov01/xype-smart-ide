import type { Container } from '#spine/box/container.ts';
import {
  applyChanges,
  blobsIn,
  ChangeRefusedError,
  changesIn,
  checkChanges,
  MAX_BYTES,
} from '#spine/box/changes.ts';
import { BoxError } from '#spine/errors.ts';
import { git, gitPack, gitValue } from '#spine/git.ts';
import { checkUntracked } from '#spine/work-commit.ts';

const SHA = /^[0-9a-f]{40}$/;
const TREE_MS = 5 * 60_000;
/** The box's list of changes; 2000 names are far smaller. */
/** Windows limits the length of a command line. */
const PER_CALL = 50;
const MAX_LIST = 2 * 1024 * 1024;
const IN_BOX = ['env', 'GIT_INDEX_FILE=/var/tmp/sync.index', 'git'];

/**
 * Keeps the worktree and the box's copy the same, as git trees: before a command the worktree
 * goes in, after it what the command changed comes back. Files git ignores (installed
 * libraries, build output) stay on their side. Nothing from the box is ever given to a git on
 * this machine.
 */
export class WorktreeSync {
  readonly #box: Container;
  readonly #dir: string;
  /** An index of this session's own, so the job's stays as the spine left it. */
  readonly #index: string;
  readonly #refusal: (path: string) => string | undefined;
  /** The tree both sides hold. */
  #at = '';

  constructor(
    box: Container,
    dir: string,
    index: string,
    refusal: (path: string) => string | undefined,
  ) {
    this.#box = box;
    this.#dir = dir;
    this.#index = index;
    this.#refusal = refusal;
  }

  /** The box holds the worktree's commit when it is made. */
  async start(): Promise<void> {
    const env = { GIT_INDEX_FILE: this.#index };
    await git(this.#dir, ['read-tree', 'HEAD'], { env });
    this.#at = await gitValue(this.#dir, ['rev-parse', 'HEAD^{tree}']);
    await this.#ask(['read-tree', '--reset', '-u', this.#at]);
  }

  /** The worktree as it is now goes into the box. */
  async push(): Promise<void> {
    const now = await this.#worktree();
    if (now === this.#at) return;
    await this.#send(now);
  }

  /**
   * What the last command changed comes into the worktree; returns the paths. When any of it is
   * refused nothing is taken, and the box goes back to what the worktree holds.
   */
  async pull(): Promise<readonly string[]> {
    try {
      return await this.#pull();
    } catch (error) {
      if (!(error instanceof ChangeRefusedError)) throw error;
      await this.#send(await this.#worktree());
      // What git could not take is in no tree, so it would stay: a repository, for example.
      await this.#ask(['clean', '-ffdq']);
      throw error;
    }
  }

  async #pull(): Promise<readonly string[]> {
    const tree = await this.#boxTree();
    if (tree === this.#at) return [];
    const list = ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--no-renames', this.#at, tree];
    const raw = await this.#answer(list, { maxBytes: MAX_LIST });
    const changes = changesIn(raw);
    const known = await this.#names(this.#at);
    checkChanges(changes, this.#refusal, known);
    await this.#refuseIgnored(
      changes.map(({ path }) => path).filter((path) => !known.includes(path)),
    );
    const ids = [...new Set(changes.flatMap(({ blob }) => (blob === undefined ? [] : [blob])))];
    const input = ids.map((id) => `${id}\n`).join('');
    const batch =
      ids.length === 0
        ? Buffer.alloc(0)
        : await this.#answer(['cat-file', '--batch'], { input, maxBytes: MAX_BYTES });
    const blobs = blobsIn(batch, ids);
    await this.#expectNoOtherChange(changes.map(({ path }) => path));
    await applyChanges(this.#dir, changes, blobs);
    const now = await this.#worktree();
    if (now === tree) this.#at = now;
    else await this.#send(now);
    return changes.map(({ path }) => path);
  }

  /** The agent can edit files while a command runs: its edit is never overwritten. */
  async #expectNoOtherChange(paths: readonly string[]): Promise<void> {
    const now = await this.#worktree();
    if (now === this.#at) return;
    const args = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', this.#at, now];
    const edited = new Set((await git(this.#dir, args)).stdout.split('\0'));
    const both = paths.find((path) => edited.has(path));
    if (both !== undefined) {
      throw new ChangeRefusedError(
        `${JSON.stringify(both)} was edited while the command ran; run it again`,
      );
    }
  }

  /** A file git ignores here would be in no diff and no commit, and nobody would see it. */
  async #refuseIgnored(paths: readonly string[]): Promise<void> {
    for (let i = 0; i < paths.length; i += PER_CALL) {
      const args = ['check-ignore', '--', ...paths.slice(i, i + PER_CALL)];
      const [ignored = ''] = (await git(this.#dir, args, { okCodes: [1] })).stdout.split('\n');
      if (ignored !== '') throw new ChangeRefusedError(`${ignored} is a file the project ignores`);
    }
  }

  async #names(tree: string): Promise<string[]> {
    const { stdout } = await git(this.#dir, ['ls-tree', '-r', '-z', '--name-only', tree]);
    return stdout.split('\0').filter((path) => path !== '');
  }

  async #worktree(): Promise<string> {
    const env = { GIT_INDEX_FILE: this.#index };
    // An agent's own tools can leave a repository too; git would run with its settings.
    await checkUntracked(this.#dir);
    await git(this.#dir, ['add', '-A'], { env });
    return (await git(this.#dir, ['write-tree'], { env })).stdout.trim();
  }

  /** An answer the last command can have spoiled or blown up: a refusal, not a broken box. */
  async #answer(
    args: readonly string[],
    options: { readonly input?: string; readonly maxBytes: number },
  ): Promise<Buffer> {
    try {
      return await this.#ask(args, options);
    } catch (error) {
      if (!(error instanceof BoxError)) throw error;
      throw new ChangeRefusedError('it changed too much, or git in the box could not say what');
    }
  }

  async #boxTree(): Promise<string> {
    let tree: string;
    try {
      await this.#ask(['add', '-A']);
      tree = (await this.#ask(['write-tree'], { maxBytes: 1024 })).toString('latin1').trim();
    } catch (error) {
      if (!(error instanceof BoxError)) throw error;
      throw new ChangeRefusedError('git in the box could not read what the command left');
    }
    if (!SHA.test(tree)) throw new ChangeRefusedError('git in the box gave no answer');
    return tree;
  }

  /** Makes the box's copy exactly this tree of the worktree's. */
  async #send(tree: string): Promise<void> {
    if (tree !== this.#at) {
      const input = gitPack(this.#dir, [tree, `^${this.#at}`]);
      await this.#ask(['index-pack', '--stdin'], { input });
    }
    await this.#ask(['read-tree', '--reset', '-u', tree]);
    this.#at = tree;
  }

  #ask(
    args: readonly string[],
    options: { input?: string | ReturnType<typeof gitPack>; maxBytes?: number } = {},
  ): Promise<Buffer> {
    const what = 'the files could not be brought in step';
    return this.#box.tell(what, [...IN_BOX, ...args], { ...options, timeoutMs: TREE_MS });
  }
}
