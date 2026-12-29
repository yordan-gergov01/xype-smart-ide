import { join } from 'node:path';

import { PROJECT } from 'xype-config';

import { lstatIfAny, readIfAny } from '#spine/fs-paths.ts';
import { git } from '#spine/git.ts';

/** The project as git knows it: its files, with `/`, and the text of the small ones. */
export interface ProjectFiles {
  readonly paths: readonly string[];
  /** '' for a missing, linked or very large file. */
  text(path: string): Promise<string>;
}

/** The tracked files, and new ones git does not ignore; fails when git has no such project. */
export async function projectFiles(root: string): Promise<ProjectFiles> {
  const list = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  const { stdout } = await git(root, list);
  return {
    paths: [...new Set(stdout.split('\0').filter((path) => path !== ''))],
    text: async (path) => {
      const file = join(root, ...path.split('/'));
      const info = await lstatIfAny(file);
      if (info?.isFile() !== true || info.size > PROJECT.maxManifest) return '';
      return (await readIfAny(file)) ?? '';
    },
  };
}
