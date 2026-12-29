import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { PROGRAMS } from 'xype-config';

import { AccountStoreError } from '#spine/errors.ts';
import { windowsPowerShell } from '#spine/process-group.ts';
import {
  checkedAccount,
  checkedProject,
  parseSaved,
  type SavedAccount,
  type TestAccountStore,
} from '#spine/test-account.ts';

/** Read from disk for every call, so the integrity check watches it. */
export const CREDENTIAL_SCRIPT = fileURLToPath(new URL('./credential.ps1', import.meta.url));
/** The script's exit code when there is no such entry. */
const NONE = 3;

type Request =
  | { readonly do: 'read' | 'delete-all'; readonly target: string }
  | { readonly do: 'write'; readonly target: string; readonly secret: string };

/** The answer's text; undefined when there is no such entry. */
function ask(request: Request): Promise<string | undefined> {
  const { file, env } = windowsPowerShell();
  const flags = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];
  return new Promise((done, fail) => {
    const refuse = (): void => {
      fail(new AccountStoreError('the Windows Credential Manager could not be used'));
    };
    const child = spawn(file, [...flags, CREDENTIAL_SCRIPT], {
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      shell: false,
      windowsHide: true,
      timeout: PROGRAMS.accountTimeoutMs,
    });
    let out = '';
    child.stdout.setEncoding('ascii').on('data', (chunk: string) => {
      out += chunk;
    });
    child.stdin.on('error', () => undefined);
    child.once('error', refuse);
    child.once('close', (code) => {
      if (code === 0) done(Buffer.from(out.trim(), 'base64').toString('utf8'));
      else if (code === NONE) done(undefined);
      else refuse();
    });
    child.stdin.end(`${Buffer.from(JSON.stringify(request), 'utf8').toString('base64')}\n`);
  });
}

/** One generic entry per project and purpose, on this machine only (it does not roam). */
export class WindowsAccountStore implements TestAccountStore {
  readonly #prefix: string;

  constructor(prefix = 'xype-factory/test-account/') {
    this.#prefix = prefix;
  }

  async read(project: string, purpose: string): Promise<SavedAccount | undefined> {
    const text = await ask({ do: 'read', target: `${this.#folder(project)}${purpose}` });
    return text === undefined ? undefined : parseSaved(text);
  }

  async write(project: string, account: SavedAccount): Promise<void> {
    const known = checkedAccount(account);
    const target = `${this.#folder(project)}${known.purpose}`;
    await ask({ do: 'write', target, secret: JSON.stringify(known) });
  }

  async remove(project: string): Promise<boolean> {
    return (await ask({ do: 'delete-all', target: this.#folder(project) })) !== undefined;
  }

  /** Ends in a slash, so no project's entries are another's. */
  #folder(project: string): string {
    return `${this.#prefix}${checkedProject(project)}/`;
  }
}
