import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GitError, InvalidJobIdError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, git, gitValue } from '#spine/git.ts';
import { commitFiles, removeTestDir, sampleRepo } from '#spine/testing/git-repo.ts';
import { Worktrees } from '#spine/worktrees.ts';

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
