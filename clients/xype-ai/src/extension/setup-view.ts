// What the factory needs and uses, always in sight: the Claude account, the model of each
// step and the project's settings. A click on a row changes it.

import * as vscode from 'vscode';

import { ModelChoiceError, printable, type ModelSetting } from 'factory-spine';

import { accountText, type ClaudeState, type SignIn } from '@/factory/account';
import { modelLabel, modelsSummary, stepAbout, stepName } from '@/factory/models';

import type { ClaudeAccount } from './claude-account.ts';
import type { Factory } from './factory.ts';

type Models =
  | { readonly settings: readonly ModelSetting[] }
  | { readonly problem: string; readonly repair: string };

export type SetupNode =
  | { readonly kind: 'claude'; readonly now: SignIn }
  | { readonly kind: 'models'; readonly models: Models }
  | { readonly kind: 'step'; readonly setting: ModelSetting }
  | { readonly kind: 'project' };

const CLAUDE_ICONS: Readonly<Record<ClaudeState, string>> = {
  checking: 'loading~spin',
  missing: 'warning',
  'signed-out': 'warning',
  'signed-in': 'pass',
  'other-sign-in': 'warning',
  unknown: 'question',
};

function row(label: string, description: string, icon: string, command: string): vscode.TreeItem {
  const item = new vscode.TreeItem(label);
  item.description = description;
  item.iconPath = new vscode.ThemeIcon(icon);
  item.command = { command, title: label };
  return item;
}

function claudeItem(now: SignIn): vscode.TreeItem {
  const { state } = now;
  const { short, detail, action } = accountText(now);
  // A row does not look like a button, so it says what a click does.
  const next = state === 'signed-in' || state === 'checking' ? '' : ` · ${action}`;
  const item = row('Claude', `${short}${next}`, CLAUDE_ICONS[state], 'xype.factory.account');
  item.tooltip = `${short}\n\n${detail}`;
  return item;
}

function modelsItem(models: Models): vscode.TreeItem {
  if ('problem' in models) {
    const item = row('Models', printable(models.problem), 'warning', models.repair);
    item.tooltip = printable(models.problem);
    item.contextValue = 'models.broken';
    return item;
  }
  const item = new vscode.TreeItem('Models', vscode.TreeItemCollapsibleState.Expanded);
  item.description = modelsSummary(models.settings);
  item.iconPath = new vscode.ThemeIcon('sparkle');
  item.tooltip =
    'The models a new job uses. A job that has begun keeps the project’s models it began with, except where you chose one.';
  item.contextValue = 'models';
  return item;
}

function stepItem(setting: ModelSetting): vscode.TreeItem {
  const { step, model, byDefault, chosen, maxBudgetUsd } = setting;
  const name = stepName(step);
  const item = new vscode.TreeItem(name);
  item.description = `${modelLabel(model)}${chosen ? ' · your choice' : ''}`;
  item.tooltip = [
    stepAbout(step),
    `Model: ${model}`,
    ...(chosen ? [`The project’s model: ${byDefault}`] : []),
    `At most $${maxBudgetUsd.toFixed(2)} per run`,
    'Click to choose another model',
  ].join('\n');
  item.command = { command: 'xype.factory.models', title: 'Choose Model', arguments: [step] };
  return item;
}

export class SetupView implements vscode.TreeDataProvider<SetupNode> {
  readonly #account: ClaudeAccount;
  readonly #factory: Factory | undefined;

  constructor(account: ClaudeAccount, factory: Factory | undefined) {
    this.#account = account;
    this.#factory = factory;
  }

  readonly onDidChangeTreeData: vscode.Event<void> = (listener, thisArgs, disposables) => {
    const both = [this.#account.onDidChange, this.#factory?.onDidChange].flatMap((event) =>
      event === undefined ? [] : [event(listener, thisArgs, disposables)],
    );
    return new vscode.Disposable(() => {
      for (const one of both) one.dispose();
    });
  };

  getTreeItem(node: SetupNode): vscode.TreeItem {
    if (node.kind === 'claude') return claudeItem(node.now);
    if (node.kind === 'models') return modelsItem(node.models);
    if (node.kind === 'step') return stepItem(node.setting);
    if (this.#factory === undefined) {
      return row(
        'Project',
        'No folder is open · Open one',
        'folder',
        'workbench.action.files.openFolder',
      );
    }
    const ready = this.#factory.isSetUp();
    const [words, icon] = ready ? ['Set up', 'pass'] : ['Not set up yet · Set up', 'warning'];
    const item = row('Project', words, icon, 'xype.factory.setup');
    item.tooltip = ready
      ? 'Click to check everything a job needs'
      : 'Click to set the factory up for this project';
    return item;
  }

  async getChildren(node?: SetupNode): Promise<SetupNode[]> {
    if (node !== undefined) {
      if (node.kind !== 'models' || 'problem' in node.models) return [];
      return node.models.settings.map((setting) => ({ kind: 'step', setting }));
    }
    const claude: SetupNode = { kind: 'claude', now: this.#account.now };
    if (this.#factory?.isSetUp() !== true) return [claude, { kind: 'project' }];
    const models = await this.#factory.models().then(
      (settings): Models => ({ settings }),
      (error: unknown): Models => ({
        problem: error instanceof Error ? error.message : String(error),
        // Setup looks at the project; the person's own choices only a reset puts right.
        repair: `xype.factory.${error instanceof ModelChoiceError ? 'resetModels' : 'setup'}`,
      }),
    );
    return [claude, { kind: 'project' }, { kind: 'models', models }];
  }
}
