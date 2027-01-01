/** Enough of `vscode` to activate; it records what the extension registers. */
export const VSCODE_STUB = `
const made = { asked: [], output: [], commands: [], views: [], contexts: [], panels: [], run: {}, settings: {}, changed: [], opened: [], picks: [], offered: [], typed: '', clipboard: '', types: [], boxes: [], copied: [], texts: {}, read: [], titles: [], buttons: [], cancel: () => {} };
const panel = () => {
  const on = { gone: [], heard: [] };
  return {
    on, posted: [], visible: true, reveals: 0,
    reveal() { this.reveals += 1; },
    dispose() { const gone = on.gone.splice(0); this.gone = true; for (const tell of gone) tell(); },
    onDidDispose: (tell) => { on.gone.push(tell); }, onDidChangeViewState: (tell) => { on.seen = tell; },
    webview: {
      html: '', cspSource: 'https://ide.example',
      asWebviewUri: ({ fsPath }) => 'https://ide.example/' + fsPath.split(/[\\\\/]/).slice(-2).join('/'),
      postMessage(message) { on.posted?.(message); },
      onDidReceiveMessage: (tell) => { on.heard.push(tell); return new Disposable(); },
    },
  };
};
class EventEmitter { event = () => new Disposable(); fire() {} dispose() {} }
class Disposable { static from() { return new Disposable(); } dispose() {} }
const watcher = () => ({ onDidChange: () => {}, onDidCreate: () => {}, onDidDelete: () => {}, dispose() {} });
module.exports = {
  made, EventEmitter, Disposable,
  CancellationTokenSource: class {
    #gone = [];
    token = { onCancellationRequested: (tell) => { this.#gone.push(tell); } };
    cancel() { for (const tell of this.#gone.splice(0)) tell(); }
    dispose() {}
  },
  env: { remoteName: undefined, openExternal: async ({ address }) => { made.opened.push(address); return true; }, clipboard: { writeText: async (text) => { made.copied.push(text); }, readText: async () => made.clipboard } },
  Uri: { file: (fsPath) => ({ fsPath }), parse: (address) => ({ address }), from: (parts) => parts },
  ViewColumn: { Active: -1 },
  RelativePattern: class {},
  TreeItem: class { constructor(label) { this.label = label; } },
  ThemeIcon: class {},
  ProgressLocation: { Window: 10, Notification: 15 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  window: {
    createTreeView: (id, options) => { made.views.push([id, options.treeDataProvider]); return new Disposable(); },
    createWebviewPanel: () => { made.panels.push(panel()); return made.panels.at(-1); },
    onDidCloseTerminal: () => new Disposable(),
    createOutputChannel: () => ({ appendLine: (text) => { made.output.push(text); }, dispose() {} }),
    onDidChangeWindowState: () => new Disposable(),
    withProgress: (options, work) => work({}, { onCancellationRequested: (tell) => { made.cancel = tell; } }),
    setStatusBarMessage: () => new Disposable(),
    showInputBox: async (options, gone) => {
      made.boxes.push(options);
      const typed = made.types.length > 0 ? made.types.shift() : made.typed;
      // Stays open until the program that asked is stopped.
      return typed === 'waits' ? new Promise((done) => { gone.onCancellationRequested(() => done(undefined)); }) : typed;
    },
    showQuickPick: async (given, options) => { made.titles.push(options?.title); const items = await given; made.offered.push(items.map(({ label }) => label)); const pick = made.picks.shift(); return items.find(({ label }) => label === pick); },
    showWarningMessage: async (text, { modal, detail }, yes) => { made.asked.push([text, modal ? detail : 'beside']); return made.picks.shift() === yes ? yes : undefined; },
    showInformationMessage: async (text, ...rest) => { made.contexts.push(text); const words = rest.filter((one) => typeof one === 'string'); made.buttons.push(words); return words.includes(made.picks[0]) ? made.picks.shift() : undefined; },
    showTextDocument: async (uri) => { made.read.push(made.texts[uri.scheme](uri)); },
    showErrorMessage: (text) => { made.contexts.push(text); },
  },
  workspace: {
    onDidChangeConfiguration: (tell) => { made.changed.push(tell); return new Disposable(); },
    getConfiguration: () => ({ get: (name, other) => made.settings[name] ?? other }),
    workspaceFolders: undefined,
    createFileSystemWatcher: watcher,
    onDidCloseTextDocument: () => new Disposable(),
    registerTextDocumentContentProvider: (scheme, { provideTextDocumentContent }) => { made.texts[scheme] = provideTextDocumentContent; return new Disposable(); },
  },
  commands: {
    registerCommand: (id, run) => { made.commands.push(id); made.run[id] = run; return new Disposable(); },
    executeCommand: async (...args) => { made.contexts.push(args.at(-1)); },
  },
};
`;

interface Panel {
  readonly on: {
    readonly heard: ((message: unknown) => void)[];
    posted?: (message: unknown) => void;
    seen?: (change: unknown) => void;
  };
  readonly webview: { readonly html: string };
  readonly reveals: number;
  readonly gone?: boolean;
  dispose(): void;
}
export interface Stub {
  made: {
    /** Every question with what stands below it. */
    asked: [string, string][];
    /** What the factory's commands said. */
    output: string[];
    commands: string[];
    views: [string, Tree][];
    contexts: unknown[];
    panels: Panel[];
    run: Record<string, (of?: unknown) => Promise<unknown>>;
    settings: Record<string, string>;
    changed: ((change: unknown) => void)[];
    opened: string[];
    /** The labels the person clicks, in order, and what every list offered. */
    picks: string[];
    offered: string[][];
    /** What the person writes in an input box. */
    typed: string;
    /** The same for several boxes in a row; undefined closes one. */
    types: (string | undefined)[];
    boxes: { password?: boolean; prompt: string }[];
    copied: string[];
    /** What another program left on the clipboard. */
    clipboard: string;
    /** Texts opened in the editor. */
    read: string[];
    /** The titles of the lists that were shown. */
    titles: (string | undefined)[];
    buttons: string[][];
    /** Presses Cancel on the last notification that shows progress. */
    cancel: () => void;
  };
  env: { remoteName: string | undefined };
  workspace: { workspaceFolders: unknown };
}
export interface Tree {
  getChildren(node?: unknown): Promise<unknown[]>;
  getTreeItem(node: unknown): { label: string; description: string };
}
