import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { FAKE_SITE, FakeJira } from '#spine/testing/fake-jira.ts';
import {
  accounts,
  asked,
  cli,
  config,
  configPath,
  home,
  jira,
  news,
  out,
  repo,
  said,
  SIGN_IN,
  sink,
  useJira,
  useJiraDesk,
} from '#spine/testing/jira-desk.ts';
import { gitValue } from '#spine/git.ts';
import { withLock } from '#spine/held-lock.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { sampleIssue } from '#spine/testing/memory-issue-source.ts';
import { Worktrees } from '#spine/worktrees.ts';

useJiraDesk();

const unused = (): Promise<Error> => Promise.resolve(new Error('not taken'));
const writes = (): number =>
  jira.calls.filter(({ url, init }) => init.method !== 'GET' && !url.endsWith('/search/jql'))
    .length;
/** In Progress, In Review, Done, by their place in the list. */
const connect = (): Promise<number> =>
  cli(['connect-jira'], { types: [...SIGN_IN, '2', '3', '4'] });

/** Only a project on GitHub is reported to the hub. */
const reported = (): Promise<string> =>
  gitValue(repo, ['remote', 'add', 'origin', 'https://github.com/Acme/Shop.git']);

describe('tickets that follow their jobs', { timeout: 60_000 }, () => {
  it('asks each person, and once for the project which statuses it uses', async () => {
    expect(await connect()).toBe(0);
    const states = { started: '3', review: '4', finished: '5' };
    expect(await config()).toMatchObject({ jira: { site: FAKE_SITE, project: 'ABC', states } });
    expect(asked).toContain('May it write to tickets of ABC in your name? [y/N] ');
    expect(said()).toContain('2. In Progress');
    asked.length = 0;
    expect(await cli(['connect-jira'])).toBe(0);
    expect(asked.at(-1)).toBe('Keep these statuses? [y/N] ');
    expect(await config()).toMatchObject({ jira: { states } });
  });

  it('refuses a number that is not in the list, and settings that hold no status', async () => {
    expect(await cli(['connect-jira'], { types: [...SIGN_IN, '9'] })).toBe(1);
    expect(out.at(-1)).toContain('a number from the list');
    await cli(['connect-jira'], { types: [...SIGN_IN.slice(0, 2), '2', '3', '4'] });
    const text = await readFile(configPath(), 'utf8');
    await writeFile(configPath(), text.replace('"started": "3"', '"started": "3/x"'));
    expect(await cli(['tickets'])).toBe(1);
    expect(out.at(-1)).toContain('the ids of statuses');
  });

  it('updates the ticket when a job starts and when it stops for a person', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    const board = jira.board('ABC-12');
    expect([board.status, board.comments.length]).toEqual(['3', 1]);
    expect(await cli(['run', 'jira-abc-12'])).toBe(0);
    expect(board.comments).toHaveLength(1);
    expect(board.comments[0]?.body).toContain('the spec waits for a person to read and approve it');
    await cli(['cancel', 'jira-abc-12']);
    expect(board.comments[0]?.body).toContain('cancelled by a person');
    expect(board.status).toBe('3');
  });

  it('writes nothing for a person who said no', async () => {
    await connect();
    await cli(['connect-jira'], { yes: false, types: SIGN_IN });
    await cli(['create', '12']);
    expect(writes()).toBe(0);
    const words = [...(accounts.saved.get('acme.atlassian.net')?.values() ?? [])];
    expect(words.map(({ password }) => password)).toContain('no');
  });

  it('never fails a command, and the next one goes on', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    jira.offline = true;
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
    expect(out.at(-1)).toContain('The next command tries again');
    expect(await cli(['jira-sync'])).toBe(1);
    jira.offline = false;
    expect(await cli(['create', '12'])).toBe(0);
    expect(jira.board('ABC-12').comments[0]?.body).toContain('cancelled by a person');
    expect(await cli(['jira-sync'])).toBe(0);
    expect(out.at(-1)).toBe('Nothing is left to do in Jira.');
  });

  it('gives the sign-in to no program an earlier step may have changed', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    await new JobFolder(repo).write('jira-abc-12', 'integrity-hold.txt', 'spine/credential.ps1\n');
    jira.calls.length = 0;
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
    expect(out.at(-1)).toContain('Jira was not brought up to date');
    expect(jira.calls).toEqual([]);
  });

  it('reads no sign-in while an agent works, whatever command was refused', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    await cli(['create', '12']);
    jira.offline = true;
    await cli(['cancel', 'jira-abc-12']);
    jira.offline = false;
    const folder = new JobFolder(repo);
    await withLock(folder.path('issue-12', 'run.lock'), unused, async () => {
      jira.calls.length = 0;
      for (const words of [
        ['cancel', 'issue-12'],
        ['create', 'ABC-1'],
        ['jira-sync'],
        ['tickets'],
      ]) {
        expect(await cli(words)).toBe(1);
      }
      await cli(['recover', 'issue-12']);
      expect(jira.calls).toEqual([]);
    });
    expect(await cli(['jira-sync'])).toBe(0);
    expect(jira.board('ABC-12').comments[0]?.body).toContain('cancelled by a person');
  });

  it('reads no sign-in after a step or a trial that left a doubt', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    const trees = await Worktrees.open(repo, home);
    await mkdir(dirname(trees.trial.hold), { recursive: true });
    await writeFile(trees.trial.hold, 'git/config\n');
    jira.calls.length = 0;
    expect(await cli(['jira-sync'])).toBe(1);
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
    expect(jira.calls).toEqual([]);
    await rm(trees.trial.hold);
    // The spine was ended in the middle of a step that nobody has compared yet.
    await writeFile(trees.recordPath('jira-abc-12'), 'not whole');
    expect(await cli(['jira-sync'])).toBe(1);
    expect(jira.calls).toEqual([]);
  });

  it('goes on with jira-sync once a missing right was given', async () => {
    await connect();
    jira.readOnly = true;
    await cli(['create', 'ABC-12']);
    expect(said()).toContain('needs the scope write:jira-work');
    expect(await cli(['jira-sync'])).toBe(1);
    expect(out.at(-1)).toBe('Something is left to do in Jira.');
    jira.readOnly = false;
    expect(await cli(['jira-sync'])).toBe(0);
    expect(jira.board('ABC-12').comments).toHaveLength(1);
  });

  it('writes nothing for a job nobody started here, or for another Jira', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    await cli(['create', 'ABC-1']);
    jira.calls.length = 0;
    await rm(join(home, 'jira'), { recursive: true });
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
    expect(await cli(['jira-sync'])).toBe(0);
    expect(writes()).toBe(0);
  });

  it('moves no ticket to statuses this person did not agree to', async () => {
    await connect();
    const text = await readFile(configPath(), 'utf8');
    await writeFile(configPath(), text.replace('"started": "3"', '"started": "5"'));
    await cli(['create', 'ABC-12']);
    expect(said()).toContain('not the ones you agreed to');
    const board = jira.board('ABC-12');
    expect([board.moves, board.comments.length]).toEqual([[], 1]);
  });

  it('ends as the work did when its memory cannot be kept', async () => {
    await connect();
    await writeFile(join(home, 'jira'), 'no folder');
    expect(await cli(['create', 'ABC-12'])).toBe(0);
    expect(said()).toContain('its ticket will not follow it');
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
  });

  it('ends as the work did when a file of the project cannot be read', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    // A folder where the file should be: reading it fails as a file that is held does.
    await rm(configPath());
    await mkdir(configPath());
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
    expect(out.at(-1)).toContain('Jira was not brought up to date');
    expect(out.at(-1)).not.toContain(repo);
  });

  it('looks at a ticket the hub heard of, whatever command ran, and only once', async () => {
    await reported();
    await cli(['connect-jira'], { types: [...SIGN_IN, '2', '3', '4'] });
    await cli(['connect-jira'], { yes: false, types: SIGN_IN });
    await cli(['create', 'ABC-12']);
    jira.edit('ABC-12', { title: 'Greet nobody' });
    await cli(['create', '12']);
    expect(said()).not.toContain('its text changed');
    expect(news.asked.at(-1)).toEqual(['ABC-12']);
    news.changes.set('ABC-12', 7);
    jira.offline = true;
    await cli(['cancel', 'issue-12']);
    expect(said()).not.toContain('its text changed');
    jira.offline = false;
    await cli(['cancel', 'issue-12']);
    expect(out.filter((line) => line.includes('its text changed'))).toHaveLength(1);
    jira.calls.length = 0;
    await cli(['cancel', 'issue-12']);
    expect(jira.calls).toEqual([]);
    news.changes.set('ABC-12', 8);
    await cli(['cancel', 'issue-12']);
    expect(jira.calls.length).toBeGreaterThan(0);
    expect(writes()).toBe(0);
  });

  it('goes on without the hub, and asks it about open jobs only', async () => {
    await reported();
    await connect();
    news.silent = true;
    await cli(['create', 'ABC-12']);
    expect(news.asked).toEqual([['ABC-12']]);
    expect(jira.board('ABC-12').comments).toHaveLength(1);
    news.silent = false;
    news.down = true;
    expect(await cli(['cancel', 'jira-abc-12'])).toBe(0);
    expect(jira.board('ABC-12').comments[0]?.body).toContain('cancelled by a person');
    news.asked.length = 0;
    await cli(['create', '12']);
    expect(news.asked).toEqual([]);
  });

  it('reports that Jira gave no answer, in one word', async () => {
    await connect();
    await reported();
    await cli(['create', 'ABC-12']);
    jira.offline = true;
    await cli(['cancel', 'jira-abc-12']);
    const troubles = sink.stored.filter(({ type }) => type === 'trouble.recorded');
    expect(troubles).toMatchObject([{ trouble: 'tracker', job: { issue: 'ABC-12' } }]);
  });

  it('tells the hub no key of a project that is not reported', async () => {
    await connect();
    await cli(['create', 'ABC-12']);
    await cli(['create', '12']);
    expect(news.asked).toEqual([]);
  });

  it('counts a command that a person stopped as no trouble of Jira', async () => {
    await reported();
    await connect();
    await cli(['create', 'ABC-12']);
    const stop = new AbortController();
    const offline = (): Promise<never> => {
      stop.abort();
      return Promise.reject(new Error('stopped'));
    };
    Object.defineProperty(jira, 'fetch', { value: offline });
    expect(await cli(['cancel', 'jira-abc-12'], { stop })).toBe(0);
    expect(stop.signal.aborted).toBe(true);
    expect(sink.stored.filter(({ type }) => type === 'trouble.recorded')).toEqual([]);
  });

  it('asks for no right to write in a project of customers', async () => {
    useJira(new FakeJira([sampleIssue('ABC-12')], { kind: 'service_desk' }));
    expect(await cli(['connect-jira'], { types: SIGN_IN })).toBe(0);
    expect(asked.some((question) => question.startsWith('May it write'))).toBe(false);
    await cli(['create', 'ABC-12']);
    expect(writes()).toBe(0);
  });

  it('shows what people said and what hangs on the ticket before the job starts', async () => {
    await connect();
    jira.edit('ABC-12', { attachments: ['plan.png'] });
    const board = jira.board('ABC-12');
    board.say('Please say it in Bulgarian.');
    board.say('Only for the admins.', { visibility: { type: 'role', value: 'Administrators' } });
    board.say('Between us agents.', { jsdPublic: false });
    await cli(['create', 'ABC-12']);
    const text = (await new JobFolder(repo).read('jira-abc-12', 'issue.md')) ?? '';
    expect(text).toContain('Comment of 2026-12-10:\nPlease say it in Bulgarian.');
    expect(text).toContain('Attached files, which nobody read: plan.png');
    expect(text).toContain('not for everyone): 2');
    expect(text).not.toMatch(/admins|us agents/);
    expect(out.some((shown) => shown.includes('Please say it in Bulgarian.'))).toBe(true);
  });
});
