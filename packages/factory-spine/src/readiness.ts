import { JOBS } from 'xype-config';

import { assertSubscription } from '#spine/claude-auth.ts';
import { claudeOf, type FactoryWiring } from '#spine/cli-run.ts';
import { requirePublishedBase, type CodeHost, type HostFacts } from '#spine/code-host.ts';
import { FactoryError } from '#spine/errors.ts';
import { parseFactoryConfig } from '#spine/factory-config.ts';
import { git } from '#spine/git.ts';
import { committedOverlay } from '#spine/job-base.ts';
import { projectDocs } from '#spine/project-docs.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** One thing a first job needs; `fix` says what the person does about it. */
export interface Need {
  readonly name: string;
  readonly fix: string | undefined;
  /** Jobs work without it. */
  readonly optional?: true;
  /** The missing `factory` label, which setup can create. */
  readonly label?: true;
  /** What takes care of it, for a view that offers a click. */
  readonly by?: 'claude' | 'github' | 'commit' | 'docker';
}

/** Undefined when `work` succeeds, else why it was refused. */
async function problem(work: () => unknown): Promise<string | undefined> {
  try {
    await work();
    return undefined;
  } catch (error) {
    if (error instanceof FactoryError) return error.message;
    throw error;
  }
}

async function committed(root: string, trees: Worktrees): Promise<void> {
  const { config } = await committedOverlay(trees, await trees.projectHead());
  parseFactoryConfig(config);
  const status = ['status', '--porcelain', '--', '.factory', '.gitignore'];
  if ((await git(root, status)).stdout !== '') {
    throw new FactoryError('jobs use the committed files, and these differ');
  }
}

/** Agents start from the project's documentation; without any they learn from the code. */
async function docsNeed(trees: Worktrees): Promise<Need> {
  const docs = projectDocs(await trees.pathsAtBase(await trees.projectHead()));
  const fix =
    'none found. A README that says what the project is and how it works helps every agent';
  const name = `project documentation${docs.length > 0 ? ` (${String(docs.length)} files)` : ''}`;
  return { name, fix: docs.length > 0 ? undefined : fix, optional: true };
}

async function labelNeed(root: string, wiring: FactoryWiring): Promise<Need> {
  const name = `label ${JOBS.label}`;
  const known: boolean[] = [];
  const fix = await problem(async () => {
    known.push(await (await wiring.issues(root)).hasLabel(JOBS.label, wiring.signal));
  });
  if (fix !== undefined || known.includes(true)) return { name, fix };
  return { name, fix: 'create it on GitHub, or let setup do it', label: true };
}

const SIGN_IN = 'sign in to GitHub; when you are signed in, check your internet connection';

/** What the repository on GitHub needs; only the first when it does not answer. */
async function repositoryNeeds(
  root: string,
  trees: Worktrees,
  wiring: FactoryWiring,
): Promise<readonly Need[]> {
  const { signal } = wiring;
  let host: CodeHost | undefined;
  let facts: HostFacts;
  try {
    host = await wiring.host(root);
    facts = await host.facts(signal);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    // Only now: a sign-in may come from the environment, and GitHub's answer is what counts.
    if (host !== undefined && (await wiring.github?.signedIn(signal)) === false) {
      return [{ name: 'GitHub sign-in', fix: SIGN_IN, by: 'github' }];
    }
    return [{ name: 'GitHub', fix: error.message }];
  }
  const need = (name: string, ok: boolean, fix: string): Need => ({
    name,
    fix: ok ? undefined : fix,
  });
  const squash = 'not allowed there: merge on GitHub and record it with mark-merged';
  const published = await problem(async () => {
    await requirePublishedBase(host, await trees.projectHead(), signal);
  });
  return [
    { name: 'GitHub', fix: undefined },
    need('you can push to the repository', facts.canWrite, 'ask its owner for write access'),
    need('issues', facts.issues, 'turn them on in the repository settings on GitHub'),
    { ...need('merging from the factory', facts.squash, squash), optional: true },
    { name: 'current commit is on GitHub', fix: published, by: 'commit' },
    ...(facts.canWrite ? [await labelNeed(root, wiring)] : []),
  ];
}

/** Everything a first job needs, asked without spending or changing anything. */
export async function readiness(
  root: string,
  trees: Worktrees,
  wiring: FactoryWiring,
): Promise<readonly Need[]> {
  const settings = await problem(() => committed(root, trees));
  const claude = await problem(async () => {
    assertSubscription(await claudeOf(wiring).auth.status(wiring.signal));
  });
  const commit = `commit and push .factory and .gitignore (${settings ?? ''})`;
  return [
    { name: 'settings committed', fix: settings === undefined ? undefined : commit, by: 'commit' },
    { name: 'Claude sign-in', fix: claude, by: 'claude' },
    {
      name: 'Docker, for the closed box',
      fix: await problem(() => wiring.boxes.ready(wiring.signal)),
      by: 'docker',
    },
    await docsNeed(trees),
    ...(await repositoryNeeds(root, trees, wiring)),
  ];
}

/** The same for a view, which has only the project's folder. */
export const projectNeeds = async (root: string, wiring: FactoryWiring): Promise<readonly Need[]> =>
  readiness(root, await Worktrees.open(root, wiring.xypeHome), wiring);
