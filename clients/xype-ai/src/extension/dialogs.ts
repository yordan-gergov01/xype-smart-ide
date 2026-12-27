import * as vscode from 'vscode';

import { printable } from 'factory-spine';

/** The IDE turns `[words](address)` in a notification into a link; a message never needs one. */
function plain(message: string): string {
  return printable(message).replaceAll('\t', ' ').replaceAll('](', '] (');
}

export function showError(error: unknown, from = 'Factory'): void {
  const message = error instanceof Error ? error.message : String(error);
  void vscode.window.showErrorMessage(`${from}: ${plain(message)}`);
}

export function showInformation(
  message: string,
  ...buttons: string[]
): Thenable<string | undefined> {
  return vscode.window.showInformationMessage(plain(message), ...buttons);
}
