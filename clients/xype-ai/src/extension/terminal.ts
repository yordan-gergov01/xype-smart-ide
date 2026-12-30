// The way out when Claude's sign-in does not open a browser by itself: the same sign-in in a
// terminal, which shows its address. Nothing else of the factory needs one.

import { homedir } from 'node:os';
import { join } from 'node:path';

import * as vscode from 'vscode';

import { signInEnvironment } from '@/factory/environment';
import { findNode, NO_NODE } from '@/factory/node';

export async function signInTerminal(dist: string): Promise<vscode.Terminal> {
  const node = await findNode(dist, process.env, process.platform);
  if (node === undefined) throw new Error(NO_NODE);
  const cwd = homedir();
  const terminal = vscode.window.createTerminal({
    name: 'Sign in to Claude',
    cwd,
    shellPath: node,
    shellArgs: [join(dist, 'xype-factory', 'cli.mjs'), 'login', '--root', cwd],
    // Strict: no terminal setting of a project takes part.
    env: signInEnvironment(process.env),
    strictEnv: true,
    isTransient: true,
  });
  terminal.show();
  return terminal;
}
