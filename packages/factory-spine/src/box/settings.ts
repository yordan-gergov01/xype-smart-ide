import { BOX } from 'xype-config';

import { FactoryError } from '#spine/errors.ts';
import { isRecord, onlyKeys, type Fields } from '#spine/fields.ts';

/** One command an agent may run in the box, by its name. */
export interface BoxCommand {
  /** A shell line of the project's own, fixed by a person. */
  readonly run: string;
  /** The folder it runs in, relative to the project, with `/`; '' is the project. */
  readonly dir: string;
  /** Whether the agent may add words, such as the files to test. */
  readonly args: boolean;
  /** Whether it may reach the package registries, as `install.sh` may. */
  readonly network: boolean;
  /** What it is for, for the agent. */
  readonly about: string;
}

/** `.factory/box.json`, validated. */
export interface BoxSettings {
  readonly commands: ReadonlyMap<string, BoxCommand>;
  /** The only hosts the install and commands with `network` may reach: package registries. */
  readonly hosts: readonly string[];
}

/** `.factory/box.json` is not what the factory expects; the message never quotes it. */
export class BoxSettingsError extends FactoryError {
  override name = 'BoxSettingsError';

  constructor(problem: string) {
    super(`.factory/box.json is not valid: ${problem}.`);
  }
}

const NAME = /^[a-z][a-z0-9-]{0,39}$/;
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DIR = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^\\/\p{C}:][^\\\p{C}:]{0,199}$/u;
const LINE = /^[^\p{C}]{1,1000}$/u;

/** Commands every box has. They work on the box's copy; what changes comes back checked. */
export const BUILT_IN: ReadonlyMap<string, BoxCommand> = new Map(
  (
    [
      ['list', 'ls -la --', 'lists folders; installed libraries are only here'],
      [
        'show',
        `f() { sed -n "\${2:-1},\${3:-${String(BOX.showLines)}}p" -- "$1"; }; f`,
        'FILE [FROM TO]: prints lines',
      ],
      [
        'search',
        `f() { grep -rnIE --exclude-dir=.git -m ${String(BOX.foundPerFile)} -e "$1" -- "\${2:-.}" | head -n ${String(BOX.foundLines)}; }; f`,
        'PATTERN [FOLDER]: finds text, also in installed libraries',
      ],
      ['remove', 'rm -r --', 'removes files or folders of the project'],
      ['move', 'mv --', 'FROM TO: renames a file or folder of the project'],
    ] as const
  ).map(([name, run, about]) => [name, { run, dir: '', args: true, network: false, about }]),
);

/** The name under which an agent can repeat `install.sh`. */
export const INSTALL = 'install';

function fail(problem: string): never {
  throw new BoxSettingsError(problem);
}

const FIELDS: Readonly<Record<string, readonly [(value: unknown) => boolean, string]>> = {
  run: [(value) => typeof value === 'string' && LINE.test(value), 'one line'],
  dir: [
    (value) => typeof value === 'string' && (value === '' || DIR.test(value)),
    'a folder of the project',
  ],
  about: [(value) => typeof value === 'string' && (value === '' || LINE.test(value)), 'one line'],
  args: [(value) => typeof value === 'boolean', 'true or false'],
  network: [(value) => typeof value === 'boolean', 'true or false'],
};

function commandOf(name: string, value: unknown): BoxCommand {
  if (!NAME.test(name)) fail('the name of a command must be lowercase letters, digits and "-"');
  if (BUILT_IN.has(name) || name === INSTALL) fail(`the box already has a command "${name}"`);
  if (!isRecord(value) || !onlyKeys(value, Object.keys(FIELDS))) {
    fail(`commands.${name} has unknown or no fields`);
  }
  const command = { dir: '', about: '', args: false, network: false, ...value };
  for (const [field, [fits, what]] of Object.entries(FIELDS)) {
    if (!fits((command as Fields)[field])) fail(`commands.${name}.${field} must be ${what}`);
  }
  return command as unknown as BoxCommand;
}

function commandsOf(value: unknown): Map<string, BoxCommand> {
  if (!isRecord(value) || Object.keys(value).length > BOX.maxCommands) {
    fail(`commands must be an object with at most ${String(BOX.maxCommands)} commands`);
  }
  return new Map(Object.entries(value).map(([name, one]) => [name, commandOf(name, one)]));
}

function hostsOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > BOX.maxHosts) {
    fail(`hosts must be a list of at most ${String(BOX.maxHosts)} names`);
  }
  const named = (host: unknown): host is string => typeof host === 'string' && HOST.test(host);
  return (value as unknown[]).every(named)
    ? (value as string[])
    : fail('hosts must hold names like example.com');
}

/** Validates `.factory/box.json`; errors name the problem, never the file's content. */
export function parseBoxSettings(text: string): BoxSettings {
  if (Buffer.byteLength(text, 'utf8') > BOX.maxSettingsBytes) fail('the file is too large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail('the file is not JSON');
  }
  if (!isRecord(value) || !onlyKeys(value, ['commands', 'hosts'])) fail('it has unknown fields');
  return { commands: commandsOf(value.commands ?? {}), hosts: hostsOf(value.hosts ?? []) };
}

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * The words that start a command in the box. The agent's words follow as arguments of their
 * own: the shell reads only the project's line.
 */
export function commandWords(command: BoxCommand, words: readonly string[]): string[] {
  const enter = command.dir === '' ? '' : `cd ${quoted(`./${command.dir}`)} || exit 1; `;
  return ['sh', '-c', `${enter}${command.run} "$@"`, 'sh', ...words];
}
