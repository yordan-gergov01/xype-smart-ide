import { overlayFiles } from 'factory-pack';

import type { FolderChecks } from '#spine/detect-checks.ts';

const HEAD = `#!/usr/bin/env sh
# The factory's gate runs this on a clean checkout of each build (ADR-0044), so it
# installs what it needs.
# Exit 0 passes; anything else sends the log back to the builder.
#
# Written by \`xype-factory setup\` from this project's own files. It is yours to change.
set -eu
`;

/** Windows' own `python3` can be a stub that only opens the store, so each one is tried. */
const PYTHON_ENV = `
# A fresh environment in the checkout, which is thrown away; sets $py.
python_env() {
  for python in python3 python none; do
    "$python" -c 'import venv' >/dev/null 2>&1 && break
  done
  [ "$python" != none ] || { echo "Python 3 was not found" >&2; exit 1; }
  "$python" -m venv .venv
  py=.venv/bin/python
  [ -e "$py" ] || py=.venv/Scripts/python.exe
}
`;

function block({ toolchain, dir, install, checks }: FolderChecks): string {
  const enter = dir === '' ? [] : [`cd '${dir}'`];
  const lines = [...enter, ...install, ...checks].map((line) => `  ${line}`);
  return ['', `# ${dir === '' ? '' : `${dir}: `}${toolchain}`, '(', ...lines, ')', ''].join('\n');
}

/** `checks.sh` for what was found. */
export function checksScript(found: readonly FolderChecks[]): string {
  const python = found.some(({ install }) => install.includes('python_env'));
  return `${HEAD}${python ? PYTHON_ENV : ''}${found.map(block).join('')}`;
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
  if (commands.length === 0) return undefined;
  return `${HEAD}${commands.map((line) => `\n(\n  ${line}\n)\n`).join('')}`;
}

/** Nobody has said yet how the project is checked, so no build could ever pass the gate. */
export function isUnfilled(checks: string): boolean {
  const template = overlayFiles().find(({ name }) => name === 'checks.sh');
  const commands = commandsIn(checks).join('\n');
  return commands === '' || commands === commandsIn(template?.content ?? '').join('\n');
}
