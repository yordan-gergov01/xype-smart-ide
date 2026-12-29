// Choosing a model: first the step, unless a row was clicked, then the model.

import { PANEL } from 'xype-config';

import * as vscode from 'vscode';

import type { ClaudeModel, ModelSetting, ModelStep } from 'factory-spine';

import { modelLabel, modelOffers, modelProblem, stepAbout, stepName } from '@/factory/models';

import type { ClaudeAccount } from './claude-account.ts';
import type { Factory } from './factory.ts';

interface StepItem extends vscode.QuickPickItem {
  readonly step: ModelStep | 'all';
}

interface ModelItem extends vscode.QuickPickItem {
  readonly offer?: { readonly model: string | undefined };
  /** The person writes the name. */
  readonly typed?: true;
}

async function pickStep(settings: readonly ModelSetting[]): Promise<ModelStep | 'all' | undefined> {
  const items: StepItem[] = [
    { step: 'all', label: 'All steps', detail: 'One model for everything' },
    ...settings.map(({ step, model }) => ({
      step,
      label: stepName(step),
      description: modelLabel(model),
      detail: stepAbout(step),
    })),
  ];
  const options = { title: 'Models', placeHolder: 'Which step?', matchOnDescription: true };
  return (await vscode.window.showQuickPick(items, options))?.step;
}

/** The list Claude Code gives now; the names are never written down here. */
async function modelItems(
  setting: ModelSetting | undefined,
  account: ClaudeAccount,
): Promise<readonly ModelItem[]> {
  let models: readonly ClaudeModel[] = [];
  let note = 'write its name';
  try {
    models = await account.models();
  } catch {
    note = 'Claude Code did not give its list now; write the name';
  }
  return [
    ...modelOffers(setting, models).map(({ model, label, note, about }) => ({
      offer: { model },
      label,
      description: note,
      ...(about !== '' && { detail: about }),
    })),
    { typed: true, label: 'Another model…', description: note },
  ];
}

async function pickModel(
  title: string,
  setting: ModelSetting | undefined,
  account: ClaudeAccount,
  endsNights: boolean,
): Promise<{ readonly model: string | undefined } | undefined> {
  const placeHolder = endsNights
    ? 'Used from the next run on. It ends your permission for nights without questions'
    : 'The models your Claude Code has. Used from the next run on';
  // The list opens at once and fills when Claude Code has answered.
  const items = modelItems(setting, account);
  const picked = await vscode.window.showQuickPick(items, { title, placeHolder });
  if (picked?.typed === undefined) return picked?.offer;
  const typed = await vscode.window.showInputBox({
    title,
    prompt: 'The model’s name as Claude Code knows it, like claude-opus-5-6',
    validateInput: modelProblem,
  });
  return typed === undefined ? undefined : { model: typed.trim() };
}

/** `of` is the step of the clicked row. */
export async function chooseModels(
  factory: Factory,
  account: ClaudeAccount,
  of?: ModelStep,
): Promise<void> {
  const settings = await factory.models();
  const step = of ?? (await pickStep(settings));
  if (step === undefined) return;
  const name = step === 'all' ? 'All steps' : stepName(step);
  const setting = settings.find((one) => one.step === step);
  // The permission holds for exactly one model of the explorer.
  const explores = settings.some((one) => one.step === 'explore');
  const endsNights = explores && (step === 'all' || step === 'explore');
  const picked = await pickModel(`Model: ${name}`, setting, account, endsNights);
  if (picked === undefined) return;
  await factory.chooseModel(step, picked.model);
  const now = picked.model === undefined ? 'the project’s model' : modelLabel(picked.model);
  vscode.window.setStatusBarMessage(`${name}: ${now} from the next run`, PANEL.messageMs);
}
