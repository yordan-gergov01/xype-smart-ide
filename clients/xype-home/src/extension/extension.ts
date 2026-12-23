// The entry, bundled to `dist/extension.cjs`; the only code here that imports `vscode`.

import { randomBytes } from 'node:crypto';

import * as vscode from 'vscode';

import { parseRequest } from '@/home/actions';
import { homePage } from '@/home/page';
import { recentProjects, type RecentProject } from '@/home/recent';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  let opening: Promise<vscode.WebviewPanel> | undefined;
  const open = async (): Promise<void> => {
    opening ??= createHome(context.extensionUri, () => (opening = undefined));
    (await opening).reveal();
  };
  context.subscriptions.push(vscode.commands.registerCommand('xype.home.open', open));
  if (isEmptyWindow()) await open();
}

async function createHome(
  extensionUri: vscode.Uri,
  onClosed: () => void,
): Promise<vscode.WebviewPanel> {
  const panel = createPanel(extensionUri, await loadProjects());
  panel.onDidDispose(onClosed);
  return panel;
}

async function loadProjects(): Promise<readonly RecentProject[]> {
  try {
    return recentProjects(await vscode.commands.executeCommand('_workbench.getRecentlyOpened'));
  } catch {
    // An internal command: if a new Code-OSS drops it, home still opens, without projects.
    return [];
  }
}

function isEmptyWindow(): boolean {
  const hasTabs = vscode.window.tabGroups.all.some((group) => group.tabs.length > 0);
  return vscode.workspace.workspaceFolders === undefined && !hasTabs;
}

function createPanel(
  extensionUri: vscode.Uri,
  projects: readonly RecentProject[],
): vscode.WebviewPanel {
  const assets = vscode.Uri.joinPath(extensionUri, 'dist');
  const panel = vscode.window.createWebviewPanel('xype.home', 'Home', vscode.ViewColumn.Active, {
    enableScripts: true,
    localResourceRoots: [assets],
  });
  const mark = vscode.Uri.joinPath(assets, 'mark.png');
  panel.iconPath = mark;
  panel.webview.onDidReceiveMessage((message: unknown) => handle(message, projects));
  panel.webview.html = homePage({
    nonce: randomBytes(16).toString('hex'),
    cspSource: panel.webview.cspSource,
    markUri: panel.webview.asWebviewUri(mark).toString(),
    projects,
  });
  return panel;
}

async function handle(message: unknown, projects: readonly RecentProject[]): Promise<void> {
  const request = parseRequest(message);
  if (request?.kind === 'action') {
    await vscode.commands.executeCommand(request.action.command);
    return;
  }
  const project = request ? projects[request.index] : undefined;
  if (project) {
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.from(project.uri));
  }
}
