// The code a job changed, in the IDE's own diff editor, read from git and never from the
// job's worktree, which an agent may be changing.

import * as vscode from 'vscode';

import type { JobChanges } from 'factory-spine';

import type { Factory } from './factory.ts';

const SCHEME = 'xype-factory';

function uriOf(commit: string, path: string): vscode.Uri {
  return vscode.Uri.from({ scheme: SCHEME, path: `/${path}`, query: commit });
}

export function provideChanges(factory: Factory): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
    provideTextDocumentContent: ({ query, path }) => factory.fileAt(query, path.slice(1)),
  });
}

function resourcesOf({ base, head, files }: JobChanges) {
  return files.map(({ path, kind }) => [
    uriOf(head, path),
    kind === 'added' ? undefined : uriOf(base, path),
    kind === 'deleted' ? undefined : uriOf(head, path),
  ]);
}

export async function showChanges(factory: Factory, id: string): Promise<void> {
  const changes = await factory.changes(id);
  if (changes === undefined) throw new Error(`${id} has not changed any code yet`);
  await vscode.commands.executeCommand('vscode.changes', `${id}: changes`, resourcesOf(changes));
}
