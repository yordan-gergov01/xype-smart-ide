import { overlayFiles } from 'factory-pack';

import type { FolderChecks } from '#spine/detect-checks.ts';

const BY =
  "# Written by `xype-factory setup` from this project's own files. It is yours to change.";

const CHECKS_HEAD = `#!/usr/bin/env sh
# The factory's gate runs this on each build, in a closed box without a network, after
# install.sh (ADR-0044, ADR-0058).
# Exit 0 passes; anything else sends the log back to the builder.
#
${BY}
set -eu
`;

const INSTALL_HEAD = `#!/usr/bin/env sh
# Installs the project's libraries in each new box. Only here can the package registries be
# reached, and nothing else (ADR-0058).
#
${BY}
set -eu
`;

function block({ toolchain, dir }: FolderChecks, commands: readonly string[]): string {
  if (commands.length === 0) return '';
  const enter = dir === '' ? [] : [`cd '${dir}'`];
  const lines = [...enter, ...commands].map((line) => `  ${line}`);
  return ['', `# ${dir === '' ? '' : `${dir}: `}${toolchain}`, '(', ...lines, ')', ''].join('\n');
}

/** `checks.sh` for what was found. */
export function checksScript(found: readonly FolderChecks[]): string {
  return `${CHECKS_HEAD}${found.map((one) => block(one, one.checks)).join('')}`;
}

/** `install.sh` for what was found. */
export function installScript(found: readonly FolderChecks[]): string {
  return `${INSTALL_HEAD}${found.map((one) => block(one, one.install)).join('')}`;
}

/** The lines that do something: not blank, a comment, or only the shell's own options. */
const commandsIn = (text: string): readonly string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^(?:#|set\s)/.test(line));

/**
 * `checks.sh` from the commands a person typed, one per line; undefined when none does
 * anything. Each runs on its own: `set -e` alone would go on after `a && b` when `a` fails.
 */
export function typedScript(text: string): string | undefined {
  const commands = commandsIn(text);
  return commands.length === 0 ? undefined : `${CHECKS_HEAD}${typed(commands)}`;
}

/** `install.sh` from what a person typed; nothing to install is an answer too. */
export const typedInstall = (text: string): string => `${INSTALL_HEAD}${typed(commandsIn(text))}`;

const typed = (commands: readonly string[]): string =>
  commands.map((line) => `\n(\n  ${line}\n)\n`).join('');

/** Nobody has said yet how the project is checked, so no build could ever pass the gate. */
export function isUnfilled(checks: string): boolean {
  const template = overlayFiles().find(({ name }) => name === 'checks.sh');
  const commands = commandsIn(checks).join('\n');
  return commands === '' || commands === commandsIn(template?.content ?? '').join('\n');
}
