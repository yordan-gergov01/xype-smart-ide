import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GitError, InvalidJobIdError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, git, gitValue } from '#spine/git.ts';
import { commitFiles, removeTestDir, sampleRepo, writeFiles } from '#spine/testing/git-repo.ts';
import type { FileRange } from '#spine/work-commit.ts';
import { Worktrees, type Worktree } from '#spine/worktrees.ts';

let repo: string;
let home: string;
let trees: Worktrees;

beforeEach(async () => {
  repo = await sampleRepo({ 'README.md': 'sample\n', '.factory/agents/intake.md': 'extra\n' });
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  trees = await Worktrees.open(repo, home);
});

afterEach(async () => {
  await removeTestDir(repo);
  await removeTestDir(home);
});

// Real git on Windows is slow under a parallel test run.
describe('Worktrees', { timeout: 30_000 }, () => {
  it('creates the job worktree on factory/<id> outside the project, from the base', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-7', base);
    expect(tree.branch).toBe('factory/issue-7');
    expect(tree.path.startsWith(home)).toBe(true);
    expect(await trees.head(tree)).toBe(base);
    expect(await gitValue(tree.path, ['symbolic-ref', 'HEAD'])).toBe('refs/heads/factory/issue-7');
  });

  it('returns the same worktree again and recreates it from the branch after removal', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-7', base);
    const later = await commitFiles(tree.path, { 'src/a.ts': 'x\n' });
    expect(await trees.ensure('issue-7', base)).toEqual(tree);
    await trees.remove('issue-7');
    const again = await trees.ensure('issue-7', base);
    expect(await trees.head(again)).toBe(later);
  });

  it('lists changed paths with renames as delete and add, and ignores exchange folders', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-8', base);
    await mkdir(join(tree.path, '.xype-out'));
    await commitFiles(tree.path, { 'src/new file.ts': 'x\n', '.xype-out/build.md': 'notes\n' });
    expect(await trees.changedPaths(tree, base)).toEqual(['src/new file.ts']);
    const common = await commonGitDir(repo);
    const exclude = await readFile(join(common, 'info', 'exclude'), 'utf8');
    expect(exclude.match(/^\/\.xype-out$/gm)).toHaveLength(1);
    await trees.ensure('issue-9', base);
    expect(
      (await readFile(join(common, 'info', 'exclude'), 'utf8')).match(/^\/\.xype-in$/gm),
    ).toHaveLength(1);
  });

  it('reports a clean tree on its branch, and notices changes, detaching and resets', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-4', base);
    await mkdir(join(tree.path, '.xype-in'));
    expect(await trees.state(tree)).toEqual({ head: base, onBranch: true, clean: true });
    await writeFile(join(tree.path, 'stray.txt'), 'x');
    expect((await trees.state(tree)).clean).toBe(false);
    const next = await commitFiles(tree.path, { 'b.ts': 'b\n' });
    expect(await trees.containsBase(tree, base)).toBe(true);
    await git(tree.path, ['checkout', '-q', '--detach']);
    expect(await trees.state(tree)).toMatchObject({ head: next, onBranch: false });
    const other = await sampleRepo({ 'o.md': 'o\n' });
    try {
      const foreign = await gitValue(other, ['rev-parse', 'HEAD']);
      expect(await trees.containsBase(tree, foreign).catch(() => false)).toBe(false);
    } finally {
      await removeTestDir(other);
    }
  });

  it('never runs a hook planted in the shared git folder', async () => {
    const common = await commonGitDir(repo);
    const marker = join(home, 'hook-ran');
    const script = `#!/bin/sh\necho ran > "${marker.replaceAll('\\', '/')}"\n`;
    await mkdir(join(common, 'hooks'), { recursive: true });
    await writeFile(join(common, 'hooks', 'post-checkout'), script, { mode: 0o755 });
    const tree = await trees.ensure('issue-6', await trees.projectHead());
    await commitFiles(tree.path, { 'c.ts': 'c\n' });
    expect(await lstatIfAny(marker)).toBeUndefined();
  });

  /** A commit of tests on the base, put aside as the test writer's. */
  async function testsOf(tree: Worktree, files: Record<string, string>): Promise<FileRange> {
    const from = await trees.head(tree);
    await writeFiles(tree.path, files);
    await trees.commitAll(tree, 'tests');
    return { from, to: await trees.head(tree) };
  }

  it('commits the kept files as they were, never through a link', async () => {
    const tree = await trees.ensure('issue-7', await trees.projectHead());
    expect(await trees.commitAll(tree, 'nothing')).toBe(false);
    const keep = [await testsOf(tree, { 'tests/a.ts': 'x\n' })];
    await rm(join(tree.path, 'tests'), { recursive: true });
    await symlink(home, join(tree.path, 'tests'), 'junction');
    await expect(trees.commitAll(tree, 'two', { keep })).rejects.toBeInstanceOf(UnsafePathError);
    expect(await lstatIfAny(join(home, 'a.ts'))).toBeUndefined();
  });

  it('keeps the tests whatever a stage did to them, the index or the ignore rules', async () => {
    const base = await commitFiles(repo, { 'tests/old.ts': 'old\n' });
    const tree = await trees.ensure('issue-7', base);
    await rm(join(tree.path, 'tests/old.ts'));
    const keep = [await testsOf(tree, { 'tests/p.ts': 'kept\n', 'tests/q.ts': 'kept\n' })];
    const kept = async (): Promise<unknown[]> => {
      const head = await trees.head(tree);
      expect((await trees.state(tree)).clean).toBe(true);
      return Promise.all(
        ['tests/p.ts', 'tests/q.ts', 'tests/old.ts'].map((path) => trees.readAtBase(head, path)),
      );
    };
    const all = ['kept\n', 'kept\n', undefined];
    // Deleted, out of the index and ignored, and a test the writer removed is back.
    await writeFiles(tree.path, { '.gitignore': 'tests/\n', 'tests/old.ts': 'back\n' });
    await git(tree.path, ['rm', '-q', '--cached', 'tests/p.ts']);
    await rm(join(tree.path, 'tests/q.ts'));
    expect(await trees.commitAll(tree, 'first', { keep })).toBe(true);
    expect(await kept()).toEqual(all);
    // A weaker copy staged and hidden, a folder in a test's place, and a stopped git's lock.
    await writeFile(join(tree.path, 'tests/p.ts'), 'weaker\n');
    await git(tree.path, ['add', '-f', 'tests/p.ts']);
    await git(tree.path, ['update-index', '--skip-worktree', 'tests/p.ts']);
    await rm(join(tree.path, 'tests/q.ts'));
    await writeFiles(tree.path, { 'tests/q.ts/in.ts': 'x\n' });
    const lock = ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'];
    await writeFile(await gitValue(tree.path, lock), '');
    expect(await trees.commitAll(tree, 'second', { keep })).toBe(false);
    expect(await kept()).toEqual(all);
    // A file in the place of the whole folder.
    await rm(join(tree.path, 'tests'), { recursive: true });
    await writeFile(join(tree.path, 'tests'), 'x\n');
    await trees.commitAll(tree, 'third', { keep });
    expect(await kept()).toEqual(all);
  });

  it('drops what stands in the way of the tests: another letter case, a folder', async () => {
    const base = await commitFiles(repo, { 'tests/old.ts': 'old\n' });
    const tree = await trees.ensure('issue-7', base);
    await rm(join(tree.path, 'tests/old.ts'));
    const range = await testsOf(tree, { 'tests/a.ts': 'kept\n' });
    await trees.resetTo(tree, base);
    await writeFiles(tree.path, { 'tests/A.ts': 'build\n' });
    await rm(join(tree.path, 'tests/old.ts'));
    await writeFiles(tree.path, { 'tests/old.ts/in.ts': 'build\n' });
    await trees.commitAll(tree, 'build', { keep: [range] });
    // Linux holds both names, so there the other one is a file of its own.
    const other = process.platform === 'linux' ? ['tests/A.ts'] : [];
    const changed = (await trees.changedPaths(tree, base)).sort();
    expect(changed).toEqual([...other, 'tests/a.ts', 'tests/old.ts']);
    expect(await trees.readAtBase(await trees.head(tree), 'tests/a.ts')).toBe('kept\n');
    expect((await trees.state(tree)).clean).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('refuses a link as a test', async () => {
    const tree = await trees.ensure('issue-7', await trees.projectHead());
    await symlink('/etc/hostname', join(tree.path, 'a.test.ts'));
    await expect(trees.commitAll(tree, 'work', { only: () => true })).rejects.toThrow('a.test.ts');
  });

  it('takes ignored output away with a reset when asked, never installed libraries', async () => {
    const base = await commitFiles(repo, { '.gitignore': 'dist/\nnode_modules/\n' });
    const tree = await trees.ensure('issue-7', base);
    const files = { 'dist/a.js': 'x\n', 'node_modules/a/i.js': 'x\n' };
    await writeFiles(tree.path, files);
    await trees.resetTo(tree, base);
    expect(await lstatIfAny(join(tree.path, 'dist/a.js'))).toBeDefined();
    await trees.resetTo(tree, base, { ignored: true });
    expect(await lstatIfAny(join(tree.path, 'dist/a.js'))).toBeUndefined();
    expect(await lstatIfAny(join(tree.path, 'node_modules/a/i.js'))).toBeDefined();
  });

  it('refuses a commit with files outside what it may touch, and names them', async () => {
    const tree = await trees.ensure('issue-7', await trees.projectHead());
    await writeFiles(tree.path, { 'a.test.ts': 'x\n', 'a.ts': 'x\n' });
    const only = (path: string): boolean => path.endsWith('.test.ts');
    await expect(trees.commitAll(tree, 'work', { only })).rejects.toThrow('not tests: a.ts;');
    await rm(join(tree.path, 'a.ts'));
    expect(await trees.commitAll(tree, 'work', { only })).toBe(true);
    await writeFile(join(await commonGitDir(repo), 'info', 'exclude'), 'b.test.ts\n');
    await writeFiles(tree.path, { 'b.test.ts': 'x\n' });
    await expect(trees.commitAll(tree, 'more', { only })).rejects.toThrow('ignore rules');
  });

  it.runIf(process.platform === 'win32')('drops a file named nul before a commit', async () => {
    const tree = await trees.ensure('issue-7', await trees.projectHead());
    await writeFile(`\\\\?\\${tree.path}\\nul`, 'x');
    await writeFile(join(tree.path, 'a.ts'), 'x\r\n');
    expect(await trees.commitAll(tree, 'chore: work')).toBe(true);
    // Committed with LF, though the file has CRLF.
    expect(await trees.readAtBase(await trees.head(tree), 'a.ts')).toBe('x\n');
    expect((await trees.state(tree)).clean).toBe(true);
  });

  it('refuses a nested repository, and removes it when the branch starts over', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-7', base);
    await git(tree.path, ['init', '-q', 'sub']);
    await commitFiles(join(tree.path, 'sub'), { 'a.ts': 'x\n' });
    await expect(trees.commitAll(tree, 'chore: work')).rejects.toThrow('nested repository');
    // Also when a stage already staged it.
    await git(tree.path, ['add', 'sub']);
    await expect(trees.commitAll(tree, 'chore: work')).rejects.toThrow('nested repository');
    await trees.resetTo(tree, base);
    expect(await lstatIfAny(join(tree.path, 'sub'))).toBeUndefined();
  });

  it('never commits files from elsewhere through a linked folder', async () => {
    const tree = await trees.ensure('issue-7', await trees.projectHead());
    const outside = join(home, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'private.txt'), 'private\n');
    await symlink(outside, join(tree.path, 'link'), 'junction');
    await trees.commitAll(tree, 'chore: work').catch(() => false);
    const { stdout } = await git(tree.path, ['ls-tree', '-r', '--name-only', 'HEAD']);
    expect(stdout).not.toContain('private.txt');
  });

  it('starts the branch over without writing through a folder turned into a link', async () => {
    const base = await commitFiles(repo, { 'src/a.ts': 'base\n' });
    const tree = await trees.ensure('issue-7', base);
    const outside = join(home, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'a.ts'), 'mine\n');
    await rm(join(tree.path, 'src'), { recursive: true });
    await symlink(outside, join(tree.path, 'src'), 'junction');
    await trees.resetTo(tree, base);
    expect(await readFile(join(outside, 'a.ts'), 'utf8')).toBe('mine\n');
    expect(await readFile(join(tree.path, 'src', 'a.ts'), 'utf8')).toBe('base\n');
  });

  it('scans a file that .gitattributes calls binary', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-7', base);
    await commitFiles(tree.path, { '.gitattributes': '*.ts -diff\n', 'a.ts': 'x\n\0\n' });
    expect((await trees.additions(tree, base)).added.get('a.ts')).toEqual(['x', '\0']);
    const next = await trees.head(tree);
    await commitFiles(tree.path, { 'a.ts': 'x\n' });
    expect(await trees.diff(tree, base, 1000)).toContain('+x');
    expect((await trees.additions(tree, next)).removed.get('a.ts')).toEqual(['\0']);
  });

  it('reads the imports and settings of the base, whatever the worktree holds', async () => {
    const base = await commitFiles(repo, {
      'src/a b.ts': "import {\n  b,\n} from './b.ts';\nconst c = 1;\n",
      'src/b.ts': `const long = "${'x'.repeat(3000)}"; import('./c.ts');\n`,
      'web/package.json': '{\n  "name": "web"\n}\n',
      'tool.py': 'from lib import x\r\n',
    });
    const tree = await trees.ensure('issue-7', base);
    await commitFiles(tree.path, { 'src/a b.ts': '' });
    // A person's own setting changes what `git grep` prints.
    await git(repo, ['config', 'grep.lineNumber', 'true']);
    const code = await trees.codeAtBase(base, new AbortController().signal);
    expect(code?.imports).toEqual(
      new Map([
        ['src/a b.ts', ['import {', "} from './b.ts';"]],
        ['tool.py', ['from lib import x']],
      ]),
    );
    expect(code?.settings.get('web/package.json')).toBe('{\n  "name": "web"\n}');
    expect(code?.paths).toContain('src/b.ts');
  });

  it('checks out a commit cleanly, and deletes a checkout without entering its links', async () => {
    const tree = await trees.ensure('issue-7', await trees.projectHead());
    const kept = join(home, 'kept');
    await mkdir(kept);
    await writeFile(join(kept, 'a.txt'), 'x\n');
    const sha = await trees.head(tree);
    const path = await trees.checkout('issue-7', sha);
    expect(await gitValue(path, ['rev-parse', 'HEAD'])).toBe(sha);
    await symlink(kept, join(path, 'link'), 'junction');
    expect(await lstatIfAny(join(await trees.checkout('issue-7', sha), 'link'))).toBeUndefined();
    await trees.remove('issue-7');
    expect(await lstatIfAny(path)).toBeUndefined();
    expect(await readFile(join(kept, 'a.txt'), 'utf8')).toBe('x\n');
  });

  it('reads committed overlay files from the base only', async () => {
    const base = await trees.projectHead();
    expect(await trees.readAtBase(base, '.factory/agents/intake.md')).toBe('extra\n');
    expect(await trees.readAtBase(base, '.factory/missing.json')).toBeUndefined();
    expect(await trees.listAtBase(base, '.factory/agents')).toEqual(['intake.md']);
    expect(await trees.listAtBase(base, '.factory/none')).toEqual([]);
  });

  it('refuses bad ids, short commit ids and a plain folder at the job place', async () => {
    const base = await trees.projectHead();
    await expect(trees.ensure('../x', base)).rejects.toBeInstanceOf(InvalidJobIdError);
    await expect(trees.ensure('issue-1', 'abc')).rejects.toBeInstanceOf(GitError);
    const tree = await trees.ensure('issue-2', base);
    await trees.remove('issue-2');
    await mkdir(tree.path, { recursive: true });
    await expect(trees.ensure('issue-2', base)).rejects.toBeInstanceOf(GitError);
  });

  it('refuses a link at the job place', async () => {
    const base = await trees.projectHead();
    const tree = await trees.ensure('issue-3', base);
    await trees.remove('issue-3');
    const elsewhere = join(home, 'elsewhere');
    await mkdir(elsewhere);
    await symlink(elsewhere, tree.path, 'junction');
    await expect(trees.ensure('issue-3', base)).rejects.toBeInstanceOf(UnsafePathError);
  });
});
