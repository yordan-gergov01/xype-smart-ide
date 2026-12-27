// The commands that spend the person's Claude plan run in a terminal they see: the command
// line shows the plan and asks there, and Ctrl+C stops it.

import { join } from 'node:path';

import * as vscode from 'vscode';

import { findNode, NO_NODE } from '@/factory/node';

const TASK_TYPE = 'xype-factory';
/** Between the click and the moment the IDE lists the task. */
const starting = new Set<string>();

/**
 * A project's terminal settings may set variables for its terminals; these decide what runs
 * and where the factory keeps its records, so they are the IDE's own, or empty.
 */
function ownEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  const own = (name: string): string => env[name] ?? '';
  // Windows spells it `Path`; a second spelling would be a second variable.
  const path = Object.entries(env).filter(([name]) => name.toUpperCase() === 'PATH');
  return {
    ...Object.fromEntries(path.map(([name, value]) => [name, value ?? ''])),
    NODE_OPTIONS: '',
    NODE_TLS_REJECT_UNAUTHORIZED: '',
    XYPE_HOME: own('XYPE_HOME'),
    XYPE_CLAUDE_PATH: own('XYPE_CLAUDE_PATH'),
    // Otherwise a project could name its own address for the person's client secret.
    XYPE_HUB_URL: own('XYPE_HUB_URL'),
    XYPE_HUB_CA_FILE: own('XYPE_HUB_CA_FILE'),
    XYPE_HUB_CLIENT_ID: own('XYPE_HUB_CLIENT_ID'),
    XYPE_HUB_CLIENT_SECRET: own('XYPE_HUB_CLIENT_SECRET'),
  };
}

export async function runInTerminal(
  dist: string,
  root: string,
  words: readonly string[],
): Promise<void> {
  const name = words.join(' ');
  const running = vscode.tasks.taskExecutions.some(
    ({ task }) => task.definition.type === TASK_TYPE && task.name === name,
  );
  if (running || starting.has(name)) throw new Error(`"${name}" runs already; see its terminal`);
  starting.add(name);
  try {
    await start(dist, root, words);
  } finally {
    starting.delete(name);
  }
}

async function start(dist: string, root: string, words: readonly string[]): Promise<void> {
  const node = await findNode(dist, process.env, process.platform);
  if (node === undefined) throw new Error(NO_NODE);
  const name = words.join(' ');
  const cli = join(dist, 'xype-factory', 'cli.mjs');
  // No shell, so no path or name needs quoting.
  const execution = new vscode.ProcessExecution(node, [cli, ...words, '--root', root], {
    cwd: root,
    env: ownEnvironment(process.env),
  });
  const task = new vscode.Task(
    { type: TASK_TYPE, words: name },
    vscode.TaskScope.Workspace,
    name,
    'XYPE Factory',
    execution,
    [],
  );
  task.presentationOptions = {
    reveal: vscode.TaskRevealKind.Always,
    panel: vscode.TaskPanelKind.Dedicated,
    focus: true,
  };
  await vscode.tasks.executeTask(task);
}
