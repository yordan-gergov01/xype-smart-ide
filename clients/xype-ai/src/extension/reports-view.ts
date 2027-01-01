// The sorted reports in the side bar: what was reported, how urgent it looks and why.

import * as vscode from 'vscode';

import {
  bySeverity,
  detailsOf,
  kindText,
  printable,
  verdictText,
  type SortedReport,
} from 'factory-spine';

import type { Factory, TypedReport } from './factory.ts';
import { confirm } from './questions.ts';

interface Detail {
  readonly id: string;
  readonly name: string;
  readonly text: string;
}

export type ReportNode =
  | { readonly report: SortedReport }
  | { readonly added: TypedReport }
  | { readonly detail: Detail }
  | { readonly broken: string };

function iconOf({ security, duplicateOf, verdict, questions, kind }: SortedReport): string {
  if (security !== undefined) return 'shield';
  if (duplicateOf !== undefined) return 'copy';
  if (verdict === 'not-real') return 'circle-slash';
  if (questions.length > 0) return 'question';
  return kind === 'bug' ? 'bug' : kind === 'wish' ? 'lightbulb' : 'comment';
}

/** The word a person needs first; an icon alone says nothing to a screen reader. */
function stateOf(report: SortedReport): string {
  if (report.security !== undefined) return 'security';
  if (report.duplicateOf !== undefined) return `repeats ${report.duplicateOf}`;
  return report.questions.length > 0 ? 'needs you' : verdictText(report);
}

function reportItem(report: SortedReport): vscode.TreeItem {
  const item = new vscode.TreeItem(
    printable(report.title),
    vscode.TreeItemCollapsibleState.Collapsed,
  );
  item.id = report.key;
  const changed = report.outdated === true ? ' · out of date' : '';
  item.description = printable(`${stateOf(report)}${changed} · ${kindText(report)}`);
  item.tooltip = printable(
    [report.title, ...detailsOf(report).map(([name, text]) => `${name}: ${text}`)].join('\n\n'),
  );
  item.iconPath = new vscode.ThemeIcon(iconOf(report));
  const from = report.url === undefined ? 'report' : 'report.linked';
  item.contextValue = report.source === 'typed' ? 'report.typed' : from;
  return item;
}

/** Added and not sorted: it can be deleted all the same. */
function addedItem({ ref, title }: TypedReport): vscode.TreeItem {
  const item = new vscode.TreeItem(printable(title));
  item.id = ref;
  item.description = 'not sorted yet';
  item.iconPath = new vscode.ThemeIcon('note');
  item.contextValue = 'report.typed';
  return item;
}

function detailItem({ id, name, text }: Detail): vscode.TreeItem {
  const item = new vscode.TreeItem(name);
  item.id = id;
  item.description = printable(text);
  item.tooltip = printable(text);
  return item;
}

function brokenItem(why: string): vscode.TreeItem {
  const item = new vscode.TreeItem('The reports cannot be read');
  item.description = printable(why);
  item.tooltip = printable(why);
  item.iconPath = new vscode.ThemeIcon('error');
  return item;
}

export class ReportsView implements vscode.TreeDataProvider<ReportNode> {
  readonly #factory: Factory | undefined;

  constructor(factory: Factory | undefined) {
    this.#factory = factory;
  }

  readonly onDidChangeTreeData: vscode.Event<void> = (listener, thisArgs, disposables) =>
    this.#factory?.onDidChange(listener, thisArgs, disposables) ?? new vscode.Disposable(() => {});

  getTreeItem(node: ReportNode): vscode.TreeItem {
    if ('broken' in node) return brokenItem(node.broken);
    if ('added' in node) return addedItem(node.added);
    return 'report' in node ? reportItem(node.report) : detailItem(node.detail);
  }

  async getChildren(node?: ReportNode): Promise<ReportNode[]> {
    if (node !== undefined) {
      if (!('report' in node)) return [];
      const { report } = node;
      return detailsOf(report).map(([name, text], at) => ({
        detail: { id: `${report.key}/${String(at)}`, name, text },
      }));
    }
    try {
      const reports = (await this.#factory?.reports()) ?? [];
      const added = (await this.#factory?.notSorted()) ?? [];
      return [
        ...bySeverity(reports).map((report) => ({ report })),
        ...added.map((one) => ({ added: one })),
      ];
    } catch (error) {
      return [{ broken: error instanceof Error ? error.message : String(error) }];
    }
  }
}

const reportOf = (of: unknown): SortedReport | undefined =>
  typeof of === 'object' && of !== null && 'report' in of
    ? (of as { readonly report: SortedReport }).report
    : undefined;

const addedOf = (of: unknown): TypedReport | undefined =>
  typeof of === 'object' && of !== null && 'added' in of
    ? (of as { readonly added: TypedReport }).added
    : undefined;

/** Opens the report where it came from; only an address the spine took from its source. */
export async function openReport(of: unknown): Promise<void> {
  const url = reportOf(of)?.url;
  if (url?.startsWith('https://') === true) await vscode.env.openExternal(vscode.Uri.parse(url));
}

/** Deletes a report the person added. */
export async function dropReport(factory: Factory, of: unknown): Promise<void> {
  const report = reportOf(of) ?? addedOf(of);
  if (report === undefined) return;
  const question = `Delete "${printable(report.title)}"?`;
  const options = {
    modal: true,
    detail: 'It is only on this computer and cannot be brought back.',
  };
  if ((await vscode.window.showWarningMessage(question, options, 'Delete')) !== 'Delete') return;
  await factory.dropReport(report.ref);
}

/** A report somebody told the person: copied there, shown here, and added after a yes. */
export async function addReport(factory: Factory): Promise<boolean> {
  const words = (await vscode.env.clipboard.readText()).trim();
  if (words === '') {
    throw new Error('Copy the text of the report first, then choose this command again.');
  }
  const gone = new vscode.CancellationTokenSource();
  const question = 'Add the text you copied as a report?';
  // The whole text: a part that is not shown could be what must not be added.
  const yes = await confirm('Add', question, [words], gone.token);
  gone.dispose();
  if (!yes) return false;
  await factory.addReport(words);
  return true;
}
