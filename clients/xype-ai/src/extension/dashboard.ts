// The dashboard's tab. The page asks, the relay answers from the hub; the session belongs to
// the window, so closing the tab does not end it (ADR-0054).

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as vscode from 'vscode';
import { HttpHub, HubRelay, RememberingHub, type Port } from 'webview-ui/hub';

import { hubAddress, type HubAddress } from '@/dashboard/address';
import { KeychainStore } from '@/dashboard/credentials';
import { nodeFetch } from '@/dashboard/node-fetch';
import { dashboardPage } from '@/dashboard/page';

import { showError, showInformation } from './dialogs.ts';

const SETTINGS = 'xype.hub';
const complain = (error: unknown): void => {
  showError(error, 'Dashboard');
};

export class Dashboard implements vscode.Disposable {
  readonly #folder: string;
  readonly #secrets: vscode.SecretStorage;
  readonly #settings: vscode.Disposable;
  #hub: Promise<RememberingHub> | undefined;
  #panel: vscode.WebviewPanel | undefined;

  constructor(extensionPath: string, secrets: vscode.SecretStorage) {
    this.#folder = join(extensionPath, 'dist', 'dashboard');
    this.#secrets = secrets;
    this.#settings = vscode.workspace.onDidChangeConfiguration((change) => {
      if (change.affectsConfiguration(SETTINGS)) this.#leaveHub();
    });
  }

  dispose(): void {
    this.#settings.dispose();
    this.#leaveHub();
  }

  async open(): Promise<void> {
    if (this.#panel !== undefined) {
      this.#panel.reveal();
      return;
    }
    try {
      // There a project's own container decides what a host name and a file are.
      if (vscode.env.remoteName !== undefined) {
        throw new Error('it opens only in a window on this computer');
      }
      const address = addressFromSettings();
      if (address === undefined) await askForAddress();
      else await this.#show(address);
    } catch (error) {
      complain(error);
    }
  }

  /** Another address is another hub: nothing of the old session may reach it. */
  #leaveHub(): void {
    this.#hub?.then(
      (hub) => {
        hub.close();
      },
      () => undefined, // Whoever opened it has heard of it.
    );
    this.#hub = undefined;
    this.#panel?.dispose();
  }

  async #show(address: HubAddress): Promise<void> {
    const panel = vscode.window.createWebviewPanel(
      'xype.dashboard',
      'Dashboard',
      vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [vscode.Uri.file(this.#folder)] },
    );
    this.#panel = panel;
    panel.onDidDispose(() => {
      if (this.#panel === panel) this.#panel = undefined;
    });
    const connecting = (this.#hub ??= this.#connect(address));
    try {
      this.#fill(panel, await connecting, await readFile(join(this.#folder, 'index.html'), 'utf8'));
    } catch (error) {
      if (this.#hub === connecting) this.#hub = undefined;
      panel.dispose();
      throw error;
    }
  }

  #fill(panel: vscode.WebviewPanel, hub: RememberingHub, html: string): void {
    // Closed meanwhile, by the person or by a change of the settings.
    if (this.#panel !== panel) return;
    const { webview } = panel;
    const relay = new HubRelay(hub, portOf(webview));
    panel.onDidDispose(() => {
      relay.dispose();
    });
    // The IDE throws a hidden page away and loads it again; its calls end with it.
    panel.onDidChangeViewState(() => {
      if (!panel.visible) relay.reset();
    });
    webview.html = dashboardPage(html, {
      cspSource: webview.cspSource,
      addressOf: (file) =>
        webview.asWebviewUri(vscode.Uri.file(join(this.#folder, file))).toString(),
    });
  }

  async #connect({ origin, caFile }: HubAddress): Promise<RememberingHub> {
    const ca = caFile === undefined ? undefined : await readCa(caFile);
    const hub = new HttpHub(`${origin}/api/v1/`, { fetch: nodeFetch(ca) });
    return RememberingHub.open(hub, new KeychainStore(this.#secrets, origin, complain));
  }
}

function addressFromSettings(): HubAddress | undefined {
  const settings = vscode.workspace.getConfiguration(SETTINGS);
  return hubAddress(settings.get('url', ''), settings.get('caFile', ''));
}

async function askForAddress(): Promise<void> {
  const set = 'Set Address';
  if ((await showInformation("Set the address of your team's hub first.", set)) !== set) return;
  await vscode.commands.executeCommand('workbench.action.openSettings', SETTINGS);
}

async function readCa(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    throw new Error('the file in xype.hub.caFile cannot be read');
  }
}

function portOf(webview: vscode.Webview): Port {
  return {
    post: (message) => void webview.postMessage(message),
    onMessage: (listener) => {
      const heard = webview.onDidReceiveMessage(listener);
      return () => {
        heard.dispose();
      };
    },
  };
}
