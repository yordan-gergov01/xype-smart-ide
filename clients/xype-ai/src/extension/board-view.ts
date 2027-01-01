// The jobs in the side bar, as the IDE's own tree: keyboard, screen reader and themes work
// as everywhere else.

import * as vscode from 'vscode';

import { issueName, printable, type JobSummary } from 'factory-spine';

import { board, groupOf, stateOf, type BoardGroup, type Group } from '@/factory/board';

import type { Factory } from './factory.ts';

/** The jobs could not be read: an empty board would hide it. */
interface Broken {
  readonly broken: string;
}

export type Node = BoardGroup | JobSummary | Broken;

const ICONS: Readonly<Record<Group, string>> = {
  'Needs you': 'bell-dot',
  Running: 'sync',
  'Ready to run': 'play-circle',
  Finished: 'pass',
};

function groupItem(group: BoardGroup): vscode.TreeItem {
  const { Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
  const item = new vscode.TreeItem(group.name, group.name === 'Finished' ? Collapsed : Expanded);
  item.id = group.name;
  item.description = String(group.jobs.length);
  return item;
}

function jobItem(summary: JobSummary): vscode.TreeItem {
  const { job, title } = summary;
  const group = groupOf(summary);
  const name = printable(title ?? '');
  const item = new vscode.TreeItem(name === '' ? job.id : `${issueName(job.issue)} ${name}`);
  item.id = job.id;
  item.description = stateOf(summary);
  item.tooltip = `${job.id}: ${group}, ${stateOf(summary)}`;
  item.iconPath = new vscode.ThemeIcon(ICONS[group]);
  item.contextValue = group === 'Ready to run' ? 'job.ready' : 'job.other';
  item.command = { command: 'xype.factory.open', title: 'Open Job', arguments: [job.id] };
  return item;
}

function brokenItem({ broken }: Broken): vscode.TreeItem {
  const item = new vscode.TreeItem('The jobs cannot be read');
  item.description = printable(broken);
  item.tooltip = printable(broken);
  item.iconPath = new vscode.ThemeIcon('error');
  return item;
}

export class BoardView implements vscode.TreeDataProvider<Node> {
  readonly #factory: Factory | undefined;

  constructor(factory: Factory | undefined) {
    this.#factory = factory;
  }

  readonly onDidChangeTreeData: vscode.Event<void> = (listener, thisArgs, disposables) =>
    this.#factory?.onDidChange(listener, thisArgs, disposables) ?? new vscode.Disposable(() => {});

  getTreeItem(node: Node): vscode.TreeItem {
    if ('broken' in node) return brokenItem(node);
    return 'jobs' in node ? groupItem(node) : jobItem(node);
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (node !== undefined) return 'jobs' in node ? [...node.jobs] : [];
    const factory = this.#factory;
    if (factory === undefined) return [];
    try {
      const jobs = await factory.jobs();
      const state = jobs.length > 0 ? 'jobs' : factory.isSetUp() ? 'empty' : 'new';
      await vscode.commands.executeCommand('setContext', 'xype.factory.state', state);
      return [...board(jobs)];
    } catch (error) {
      return [{ broken: error instanceof Error ? error.message : String(error) }];
    }
  }
}
