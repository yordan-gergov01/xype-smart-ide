// What the sign-in row says while things happen around it. `vscode` is a stand-in that keeps
// the listeners, so a test can close the terminal or give the window the focus.

import { beforeEach, expect, it, vi } from 'vitest';

import type { AuthStatus } from 'factory-spine';

const ide = vi.hoisted(() => ({
  closed: [] as ((terminal: unknown) => void)[],
  focused: [] as ((state: { focused: boolean }) => void)[],
  said: [] as string[],
  opened: [] as string[],
  answer: undefined as string | undefined,
}));

vi.mock('vscode', () => {
  const listen =
    <T>(all: T[]) =>
    (tell: T) => {
      all.push(tell);
      return { dispose: () => all.splice(all.indexOf(tell), 1) };
    };
  return {
    EventEmitter: class {
      event = () => ({ dispose: () => undefined });
      fire = () => undefined;
      dispose = () => undefined;
    },
    ProgressLocation: { Window: 10 },
    Uri: { parse: (address: string) => address },
    commands: { executeCommand: () => Promise.resolve() },
    env: { openExternal: (address: string) => Promise.resolve(ide.opened.push(address)) },
    window: {
      onDidCloseTerminal: listen(ide.closed),
      onDidChangeWindowState: listen(ide.focused),
      withProgress: (_options: unknown, work: () => Promise<unknown>) => work(),
      showInformationMessage: (text: string) => Promise.resolve(void ide.said.push(text)),
      showWarningMessage: (text: string) => {
        ide.said.push(text);
        return Promise.resolve(ide.answer);
      },
      showQuickPick: () => Promise.resolve(undefined),
    },
  };
});

const { ClaudeAccount } = await import('./claude-account.ts');

const OUT: AuthStatus = { loggedIn: false, method: 'none' };
const IN: AuthStatus = { loggedIn: true, method: 'claude.ai', account: 'me@example.invalid' };

/** What claude answers now; a test may hold an answer back. */
let status: () => Promise<AuthStatus>;
let checks: number;
let lists: number;
let terminals: { show: () => void }[];

function account(installed = true): InstanceType<typeof ClaudeAccount> {
  return new ClaudeAccount({
    claude: () =>
      installed
        ? {
            auth: {
              status: () => {
                checks += 1;
                return status();
              },
            },
            models: {
              list: () => {
                lists += 1;
                return Promise.resolve([{ name: 'claude-opus-5-6', about: '' }]);
              },
            },
          }
        : undefined,
    openSignIn: () => {
      terminals.push({ show: () => undefined });
      return Promise.resolve(terminals.at(-1) as never);
    },
  });
}

beforeEach(() => {
  for (const all of [ide.closed, ide.focused, ide.said, ide.opened]) all.length = 0;
  ide.answer = undefined;
  [checks, lists, terminals] = [0, 0, []];
  status = () => Promise.resolve(OUT);
});

it('says signed in after the terminal, though a check from before is still on its way', async () => {
  const mine = account();
  await mine.signIn();
  let late: (status: AuthStatus) => void = () => undefined;
  status = () => new Promise((done) => (late = done));
  // The person comes back from the browser before the sign-in is written.
  ide.focused[0]?.({ focused: true });
  status = () => Promise.resolve(IN);
  ide.closed[0]?.(terminals[0]);
  late(OUT);
  await vi.waitFor(() => {
    expect(ide.said).toEqual(['Signed in as me@example.invalid.']);
  });
  expect(mine.now.state).toBe('signed-in');
});

it('opens one terminal for two clicks, and shows it again after', async () => {
  const mine = account();
  await Promise.all([mine.signIn(), mine.signIn()]);
  await mine.signIn();
  expect(terminals).toHaveLength(1);
});

it('asks before it changes the account of the whole computer', async () => {
  for (const now of [IN, { loggedIn: true, method: 'api_key' }]) {
    status = () => Promise.resolve(now);
    await account().signIn();
    expect(ide.said.at(-1)).toContain('Sign in with another Claude account?');
  }
  expect(terminals).toHaveLength(0);
  ide.answer = 'Sign in again';
  await account().signIn();
  expect(terminals).toHaveLength(1);
});

it('leads to the install page when there is no Claude Code', async () => {
  const mine = account(false);
  await mine.signIn();
  await mine.act();
  expect(terminals).toHaveLength(0);
  expect(ide.opened).toHaveLength(2);
  await expect(mine.models()).rejects.toThrow('not found');
});

it('checks when the window gets the focus, only until the person is signed in', async () => {
  const mine = account();
  await mine.check();
  status = () => Promise.resolve(IN);
  ide.focused[0]?.({ focused: true });
  await vi.waitFor(() => {
    expect(mine.now.state).toBe('signed-in');
  });
  ide.focused[0]?.({ focused: true });
  expect(checks).toBe(2);
});

it('asks for the models once per sign-in, and stops listening at the end', async () => {
  const mine = account();
  await Promise.all([mine.models(), mine.models()]);
  expect(lists).toBe(1);
  await mine.check();
  await mine.models();
  expect(lists).toBe(2);
  mine.dispose();
  expect([ide.closed, ide.focused]).toEqual([[], []]);
});
