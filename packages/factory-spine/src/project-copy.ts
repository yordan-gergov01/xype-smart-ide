import { join } from 'node:path';

import { git, refuseFilters } from '#spine/git.ts';
import { isEnvFile } from '#spine/leaks.ts';

/**
 * The files of a commit in `<place>/<name>/`, without git and without anything that is not
 * committed: an agent outside a job can read the project there, and what it leaves is thrown
 * away with the folder. Environment files stay out: a search would show what they hold.
 */
export async function copyCommit(
  root: string,
  sha: string,
  { place, name }: { readonly place: string; readonly name: string },
  signal: AbortSignal,
): Promise<string> {
  await refuseFilters(root);
  const target = join(place, name);
  // An index of its own: the person's has what they staged.
  const options = { env: { GIT_INDEX_FILE: join(place, `${name}.index`) }, signal };
  await git(root, ['read-tree', sha], options);
  const { stdout } = await git(root, ['ls-files', '--cached', '-z'], options);
  const secret = stdout.split('\0').filter(isEnvFile);
  if (secret.length > 0) {
    await git(root, ['update-index', '--force-remove', '--', ...secret], options);
  }
  // It writes `<prefix><path>`, so the slash is what makes it a folder.
  const prefix = `${target.replaceAll('\\', '/')}/`;
  await git(root, ['checkout-index', '--all', '--quiet', `--prefix=${prefix}`], options);
  return target;
}
