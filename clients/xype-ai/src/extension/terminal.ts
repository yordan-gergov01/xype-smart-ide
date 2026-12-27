// The commands that spend the person's Claude plan run in a terminal they see: the command
// line shows the plan and asks there, and Ctrl+C stops it.

import { join } from 'node:path';

import * as vscode from 'vscode';

import { decidingNames, signInEnvironment } from '@/factory/environment';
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

/** A task takes the project's terminal settings, so those that could redirect it stop it. */
function refuseProjectEnvironment(): void {
  const settings = vscode.workspace.getConfiguration('terminal.integrated.env');
  const names = ['windows', 'osx', 'linux'].flatMap((platform) => {
    const found = settings.inspect<Record<string, unknown>>(platform);
    return [found?.workspaceValue, found?.workspaceFolderValue].flatMap((value) =>
      decidingNames(Object.keys(value ?? {})),
    );
  });
  if (names.length === 0) return;
  throw new Error(
    `this project's settings change ${[...new Set(names)].join(', ')} for terminals, which could ` +
      'redirect the factory. Take that out of terminal.integrated.env in its .vscode/settings.json',
  );
}

/** The factory's command line and the Node.js that runs it. */
async function commandLine(dist: string): Promise<{ node: string; cli: string }> {
  const node = await findNode(dist, process.env, process.platform);
  if (node === undefined) throw new Error(NO_NODE);
  return { node, cli: join(dist, 'xype-factory', 'cli.mjs') };
}

/** A command that needs no project, in a terminal that closes when it has worked. */
export async function openTerminal(
  dist: string,
  cwd: string,
  name: string,
  words: readonly string[],
): Promise<vscode.Terminal> {
  const { node, cli } = await commandLine(dist);
  const terminal = vscode.window.createTerminal({
    name,
    cwd,
    shellPath: node,
    shellArgs: [cli, ...words, '--root', cwd],
    // Strict: no terminal setting of a project takes part.
    env: signInEnvironment(process.env),
    strictEnv: true,
    isTransient: true,
  });
  terminal.show();
  return terminal;
}

async function start(dist: string, root: string, words: readonly string[]): Promise<void> {
  refuseProjectEnvironment();
  const { node, cli } = await commandLine(dist);
  const name = words.join(' ');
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
