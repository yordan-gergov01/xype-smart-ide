import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { overlayFiles } from 'factory-pack';

import { git, gitValue } from '#spine/git.ts';

/** Local identity and no signing, so commits never depend on the machine's git config. */
const IDENTITY = [
  '-c',
  'user.name=Sample',
  '-c',
  'user.email=sample@example.invalid',
  '-c',
  'commit.gpgsign=false',
];

/** Writes `files` (relative, `/` paths) under `dir`. */
export async function writeFiles(
  dir: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const path = join(dir, ...name.split('/'));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

/** Writes `files` and commits them; returns the commit. */
export async function commitFiles(
  dir: string,
  files: Readonly<Record<string, string>>,
  message = 'sample change',
): Promise<string> {
  await writeFiles(dir, files);
  await git(dir, ['add', '-A']);
  await git(dir, [...IDENTITY, 'commit', '--no-gpg-sign', '-q', '-m', message]);
  return gitValue(dir, ['rev-parse', 'HEAD']);
}

/** A new repository in a temporary folder with one commit of `files`. */
export async function sampleRepo(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xype-repo-'));
  await git(dir, ['init', '-q', '-b', 'master']);
  // A file-system monitor daemon would hold the folder open, and Windows then refuses
  // to delete it after the test.
  await git(dir, ['config', 'core.fsmonitor', 'false']);
  await commitFiles(dir, files, 'sample start');
  return dir;
}

/** A sample project with the overlay committed, as `setup` and a commit leave it. */
export async function sampleFactoryRepo(
  extra: Readonly<Record<string, string>> = {},
): Promise<string> {
  const overlay = Object.fromEntries(overlayFiles().map((f) => [`.factory/${f.name}`, f.content]));
  return sampleRepo({
    ...overlay,
    '.factory/checks.sh': 'echo checked\n',
    '.factory/box.Dockerfile': 'FROM node:24.24.0-bookworm\n',
    '.gitignore': '.factory/jobs/\n',
    'README.md': 'sample\n',
    ...extra,
  });
}

/** Removes a test folder, retrying while Windows still holds it for a moment. */
export async function removeTestDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
