import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GhAccess, type GitHubAccess } from '#spine/gh-login.ts';
import { FakeGitHubAccess, SAMPLE_CODE } from '#spine/testing/fake-github-access.ts';

const PROGRAM = fileURLToPath(new URL('testing/fake-gh-login.mjs', import.meta.url));
const live = (): AbortSignal => new AbortController().signal;

const real = (person: string): GitHubAccess =>
  new GhAccess({ file: process.execPath, args: [PROGRAM, person] }, { GH_HOST: 'evil.example' });

/** The same behaviour from the person's `gh` and from its fake. */
describe.each([
  [
    'GhAccess',
    {
      in: real('in'),
      out: real('out'),
      accepts: real('accepts'),
      refuses: real('refuses'),
      waits: real('waits'),
    },
  ],
  [
    'FakeGitHubAccess',
    {
      in: new FakeGitHubAccess(true),
      out: new FakeGitHubAccess(false),
      accepts: new FakeGitHubAccess(false, true),
      refuses: new FakeGitHubAccess(false, false),
      waits: new FakeGitHubAccess(false, 'never answers'),
    },
  ],
])('%s', (_, access) => {
  it('says whether the person is signed in', async () => {
    expect(await access.in.signedIn(live())).toBe(true);
    expect(await access.out.signedIn(live())).toBe(false);
  });

  it('shows the code once, and says whether GitHub accepted it', async () => {
    const codes: string[] = [];
    const show = (code: string): void => void codes.push(code);
    expect(await access.accepts.signIn(show, live())).toBe(true);
    expect(await access.refuses.signIn(show, live())).toBe(false);
    expect(codes).toEqual([SAMPLE_CODE, SAMPLE_CODE]);
  });

  it('ends when the person stops it', async () => {
    const stop = new AbortController();
    const ended = access.waits.signIn(() => {
      stop.abort();
    }, stop.signal);
    expect(await ended).toBe(false);
  });
});

it('takes a program that cannot start for no sign-in', async () => {
  const none = new GhAccess({ file: `${process.execPath}.none`, args: [] }, {});
  expect(await none.signedIn(live())).toBe(false);
});
