// What the home page can ask for. The page sends an action's id, a project's position or a
// listed job's reference, never a command or a path, so its messages cannot run anything else.

export interface HomeAction {
  readonly id: string;
  readonly label: string;
  readonly command: string;
}

export const ACTIONS: readonly HomeAction[] = [
  { id: 'open', label: 'Open folder', command: 'workbench.action.files.openFolder' },
  { id: 'clone', label: 'Clone repository', command: 'git.clone' },
  { id: 'new', label: 'New file', command: 'workbench.action.files.newUntitledFile' },
  { id: 'commands', label: 'All commands', command: 'workbench.action.showCommands' },
];

export type HomeRequest =
  | { readonly kind: 'action'; readonly action: HomeAction }
  | { readonly kind: 'project'; readonly index: number }
  | { readonly kind: 'job'; readonly ref: string }
  | { readonly kind: 'jobs' }
  | { readonly kind: 'sign-in' }
  /** The next step of the Claude sign-in. */
  | { readonly kind: 'claude' };

export function parseRequest(message: unknown): HomeRequest | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const { action: id, project, job, ask } = message as Readonly<Record<string, unknown>>;
  if (Number.isInteger(project)) return { kind: 'project', index: project as number };
  if (typeof job === 'string') return { kind: 'job', ref: job };
  if (ask === 'jobs') return { kind: 'jobs' };
  if (ask === 'sign-in') return { kind: 'sign-in' };
  if (ask === 'claude') return { kind: 'claude' };
  const action = ACTIONS.find((candidate) => candidate.id === id);
  return action ? { kind: 'action', action } : undefined;
}
