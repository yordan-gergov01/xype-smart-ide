// The entry, bundled to `dist/extension.cjs`; the only code here that imports `vscode`.

import { randomBytes } from 'node:crypto';

import * as vscode from 'vscode';

import { parseRequest, type HomeRequest } from '@/home/actions';
import { claudeHtml } from '@/home/claude';
import { JobReader } from '@/home/job-reader';
import { jobsHtml, mayRead, NO_JOBS, type HomeJobs } from '@/home/jobs';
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
  answerPage(panel, projects);
  panel.webview.html = homePage({
    nonce: randomBytes(16).toString('hex'),
    cspSource: panel.webview.cspSource,
    markUri: panel.webview.asWebviewUri(mark).toString(),
    projects,
  });
  return panel;
}

/** Does what the page asks for. It can name only what this window has listed. */
function answerPage(panel: vscode.WebviewPanel, projects: readonly RecentProject[]): void {
  const reader = new JobReader(projects.filter(mayRead), readJobs);
  let listed = NO_JOBS;
  let closed = false;
  panel.onDidDispose(() => (closed = true));
  const tell = async (words: Readonly<Record<string, string>>): Promise<void> => {
    if (!closed) await panel.webview.postMessage(words);
  };
  panel.webview.onDidReceiveMessage(async (message: unknown) => {
    const request = parseRequest(message);
    if (request === undefined) return;
    if (request.kind === 'sign-in') {
      await tell({ claude: claudeHtml(await readClaude()) });
      return;
    }
    if (request.kind === 'claude') {
      await vscode.commands.executeCommand('xype.factory.account');
      return;
    }
    if (request.kind !== 'jobs') {
      await open(request, projects, listed);
      return;
    }
    listed = await reader.refresh();
    await tell({ jobs: jobsHtml(listed) });
  });
}

async function readClaude(): Promise<unknown> {
  try {
    return await vscode.commands.executeCommand('xype.factory.claude');
  } catch {
    // `xype-ai` is off: home says nothing about the sign-in.
    return undefined;
  }
}

async function readJobs({ uri }: RecentProject): Promise<unknown> {
  const { fsPath } = vscode.Uri.from(uri);
  return vscode.commands.executeCommand('xype.factory.unfinished', fsPath);
}

async function open(
  request: Exclude<HomeRequest, { kind: 'jobs' | 'sign-in' | 'claude' }>,
  projects: readonly RecentProject[],
  { jobs }: HomeJobs,
): Promise<void> {
  if (request.kind === 'action') {
    await vscode.commands.executeCommand(request.action.command);
    return;
  }
  const job = request.kind === 'job' ? jobs.find(({ ref }) => ref === request.ref) : undefined;
  const project = request.kind === 'project' ? projects[request.index] : job?.project;
  if (!project) return;
  const uri = vscode.Uri.from(project.uri);
  if (job && isOpen(uri)) await vscode.commands.executeCommand('xype.factory.open', job.id);
  else await vscode.commands.executeCommand('vscode.openFolder', uri);
}

/** Whether the Factory panel of this window shows this project: it takes the first local one. */
function isOpen(uri: vscode.Uri): boolean {
  const shown = vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file');
  return shown?.uri.toString() === uri.toString();
}
