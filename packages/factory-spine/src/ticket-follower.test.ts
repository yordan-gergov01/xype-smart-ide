import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryError, InboundSourceError, SourceBusyError } from '#spine/errors.ts';
import type { JiraStates } from '#spine/factory-config.ts';
import { JiraBoard } from '#spine/jira-board.ts';
import { JiraTicketSource } from '#spine/jira-ticket-source.ts';
import { newJob, type HistoryEntry, type Job } from '#spine/job.ts';
import { ticketDigest, TicketFollower, type Followed } from '#spine/ticket-follower.ts';
import { TicketMemory } from '#spine/ticket-memory.ts';
import { ticketView, type TicketFacts } from '#spine/ticket-text.ts';
import { FAKE_ACCOUNT, FAKE_SITE, FakeJira } from '#spine/testing/fake-jira.ts';
import { sampleIssue } from '#spine/testing/memory-issue-source.ts';

const REF = 'ABC-12';
const STATES: JiraStates = { started: '3', review: '4', finished: '5' };
const PULL = {
  number: 7,
  url: 'https://github.com/sample/repo/pull/7',
  head: 'a'.repeat(40),
  into: 'master',
};
const FACTS: Omit<TicketFacts, 'mark'> = {
  repository: 'sample/repo',
  pull: undefined,
  evidence: undefined,
};
const PUBLISHED = { ...FACTS, pull: PULL, evidence: '## Evidence\n' };

const ISSUE = sampleIssue(REF, { title: 'Greet people', body: 'Say hello.\n' });
const at = new Date('2026-12-30T10:00:00Z');
const started: Job = newJob(REF, at);
const entry = (event: string): HistoryEntry => ({
  at: at.toISOString(),
  event,
  actor: 'spine',
  from: 'gate',
  to: 'review',
  status: 'active',
});
const waiting: Job = {
  ...started,
  stage: 'merge',
  status: 'waiting-human',
  reviewRound: 2,
  ruleBand: 'low',
  riskBand: 'medium',
  history: ['spec.approved', 'gate.failed', 'gate.passed', 'pr.opened'].map(entry),
};
const done: Job = {
  ...waiting,
  stage: 'verify',
  status: 'done',
  history: [entry('verify.passed')],
};
const cancelled: Job = { ...started, status: 'rejected', history: [entry('cancel')] };

const READ = ticketDigest({ ...ISSUE, remarks: [] });

let home: string;
/** Two repositories on one machine. */
let projects: readonly [string, string];
let jira: FakeJira;
let said: string[];
let waits: number[];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'xype-ticket-'));
  projects = [join(home, 'one'), join(home, 'two')];
  await Promise.all(projects.map((dir) => mkdir(dir)));
  jira = new FakeJira([ISSUE]);
  [said, waits] = [[], []];
});
afterEach(() => rm(home, { recursive: true, force: true }));

interface How {
  readonly facts?: Omit<TicketFacts, 'mark'>;
  readonly writes?: boolean;
  readonly again?: boolean;
  readonly states?: JiraStates;
  /** The folder of the project: another one is another repository. */
  readonly root?: string;
}

/** What one command does after it moved the job. */
async function follow(job: Job, how: How = {}): Promise<boolean> {
  const { facts = FACTS, writes = true, again = false, states = STATES, root = projects[0] } = how;
  const options = {
    place: { site: FAKE_SITE, project: 'ABC' },
    account: FAKE_ACCOUNT,
    fetch: jira.fetch,
    wait: (ms: number) => Promise.resolve(waits.push(ms)),
  };
  const memory = await TicketMemory.open(home, root);
  if ((await memory.read(job)) === undefined) await memory.begin(job, 'site', READ);
  const now = async (): Promise<Followed | undefined> => {
    const known = await memory.read(job);
    if (known === undefined) return undefined;
    return { job, known, view: ticketView(job, { ...facts, mark: known.mark }) };
  };
  return new TicketFollower({
    source: new JiraTicketSource(options),
    board: writes ? new JiraBoard(options) : undefined,
    states,
    memory,
    say: (line) => said.push(line),
    signal: new AbortController().signal,
  }).follow(job.id, now, again);
}

const written = (): number =>
  jira.calls.filter(({ url, init }) => init.method !== 'GET' && !url.endsWith('/search/jql'))
    .length;

describe('a ticket and its job', () => {
  it('shows a job from its start to its end', async () => {
    const board = jira.board(REF);
    await follow(started);
    expect(board.status).toBe('3');
    expect(board.comments).toHaveLength(1);
    expect(board.comments[0]?.body).toContain('Now: the ticket is looked at');
    await follow(waiting, { facts: PUBLISHED });
    expect(board.status).toBe('4');
    await follow(done, { facts: PUBLISHED });
    expect(board.moves).toEqual(['3', '4', '5']);
    expect(board.comments).toHaveLength(1);
    expect(board.files.map(({ text }) => text)).toEqual(['## Evidence\n']);
    expect(board.files[0]?.filename).toMatch(/^xype-evidence-[0-9a-f]{8}-a{12}\.md$/);
    expect([...board.links.values()]).toEqual([
      expect.objectContaining({
        object: {
          url: PULL.url,
          title: 'Pull request 7 in sample/repo',
          status: { resolved: true },
        },
      }),
    ]);
    expect(new Set(said)).toEqual(new Set(['it shows where the job stands.']));
  });

  it('says in the comment what the spine knows', async () => {
    await follow(waiting, { facts: PUBLISHED });
    const [comment] = jira.board(REF).comments;
    expect(comment?.body.replace(/[0-9a-f]{32}/, 'M')).toBe(
      [
        'XYPE Factory works on this ticket in sample/repo.',
        '',
        'Now: the pull request waits for a person to merge it',
        'Checks: passed, after 1 failed',
        'Reviews: round 2',
        'Risk: medium',
        `Pull request: ${PULL.url}`,
        '',
        'This comment is kept up to date. xype-mark-M',
      ].join('\n'),
    );
  });

  it('knows its own move although the answer was lost and the job went on', async () => {
    await follow(started);
    const board = jira.board(REF);
    // Jira moves the ticket, and nothing is heard of it any more.
    jira.cutAfterMove = true;
    await expect(follow(waiting, { facts: PUBLISHED })).rejects.toBeInstanceOf(SourceBusyError);
    jira.offline = false;
    expect(board.status).toBe('4');
    await follow(done, { facts: PUBLISHED });
    expect(board.moves).toEqual(['3', '4', '5']);
    expect(said.join()).not.toContain('a person moved it');
  });

  it('asks nothing of Jira but the text when nothing moved', async () => {
    await follow(started);
    const before = written();
    await follow(started);
    expect(written()).toBe(before);
    await follow(started, { again: true });
    expect(jira.board(REF).comments).toHaveLength(1);
  });

  // The move, the link, the file, the comment.
  it.each([1, 2, 3, 4])('does nothing twice when the answer to write %i is lost', async (nth) => {
    jira.lost.add(nth);
    await follow(waiting, { facts: PUBLISHED, states: { review: '4' } });
    const board = jira.board(REF);
    expect(waits).toHaveLength(1);
    expect([board.moves, board.comments.length, board.files.length, board.links.size]).toEqual([
      ['4'],
      1,
      1,
      1,
    ]);
  });

  it.each([1, 2, 3, 4])('goes on after a program that was ended at write %i', async (nth) => {
    // The same answer is lost in every try of this command, so it ends without knowing.
    [nth, nth + 1, nth + 2].forEach((one) => jira.lost.add(one));
    await follow(waiting, { facts: PUBLISHED }).catch((error: unknown) => {
      expect(error).toBeInstanceOf(SourceBusyError);
    });
    jira.lost.clear();
    await follow(waiting, { facts: PUBLISHED });
    const board = jira.board(REF);
    expect([board.comments.length, board.files.length, board.links.size]).toEqual([1, 1, 1]);
    expect(board.status).toBe('4');
  });

  it('waits as long as Jira asks, a few times, and leaves the rest for later', async () => {
    jira.offline = true;
    await expect(follow(started)).rejects.toBeInstanceOf(SourceBusyError);
    jira.offline = false;
    await follow(started);
    waits.length = 0;
    jira.busy = 2;
    await follow(waiting);
    expect(jira.board(REF).status).toBe('4');
    expect(waits).toHaveLength(2);
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(2000);
  });

  it('finds its own comment behind many others, and never touches a copy of its mark', async () => {
    await follow(started);
    const board = jira.board(REF);
    const [own] = board.comments;
    board.say(`Look: ${own?.body ?? ''}`);
    board.say(own?.body ?? '');
    for (let n = 0; n < 150; n += 1) board.say('Any news?');
    await follow(waiting);
    expect(own?.body).toContain('Now: the pull request waits');
    expect(board.comments[1]?.body).toContain('Now: the ticket is looked at');
    expect(board.comments[2]?.body).toContain('Now: the ticket is looked at');
    expect(board.comments).toHaveLength(153);
  });

  it('writes no second comment when it cannot look through them all', async () => {
    const board = jira.board(REF);
    for (let n = 0; n < 1001; n += 1) board.say('Any news?');
    await follow(started);
    expect(board.comments).toHaveLength(1001);
    expect(said.at(-1)).toContain('too many comments');
  });

  it('keeps apart the jobs of two repositories about one ticket', async () => {
    await follow(waiting, { facts: PUBLISHED });
    await follow(waiting, {
      facts: { ...PUBLISHED, repository: 'sample/other' },
      root: projects[1],
    });
    const board = jira.board(REF);
    expect([board.comments.length, board.links.size, board.files.length]).toEqual([2, 2, 2]);
  });
});

describe('the status of a ticket', () => {
  it('is left alone once a person moved it', async () => {
    await follow(started);
    const board = jira.board(REF);
    board.status = '1';
    await follow(waiting, { facts: PUBLISHED });
    expect([board.status, board.comments.length]).toEqual(['1', 1]);
    expect(said).toContain('its status is left as it is: a person moved it.');
  });

  it('still follows after a start that was missed', async () => {
    await follow(waiting);
    expect(jira.board(REF).moves).toEqual(['4']);
  });

  it('is not taken from somebody who works on it already', async () => {
    jira.board(REF).status = '4';
    await follow(started);
    expect(jira.board(REF).moves).toEqual([]);
  });

  it.each(['shut', 'forms'] as const)(
    'stays when Jira has no plain way there (%s)',
    async (why) => {
      const board = jira.board(REF);
      board[why].add('3');
      await follow(started);
      expect([board.status, board.comments.length]).toEqual(['1', 1]);
      expect(said.join()).toContain('no way there from here');
    },
  );

  it('is a person’s after they went the way the factory could not', async () => {
    await follow(started);
    const board = jira.board(REF);
    board.forms.add('4');
    await follow(waiting, { facts: PUBLISHED });
    board.status = '4';
    await follow(done, { facts: PUBLISHED });
    expect([board.status, board.moves]).toEqual(['4', ['3']]);
    expect(said).toContain('its status is left as it is: a person moved it.');
  });

  it('goes nowhere when the project names none, or when the job was cancelled', async () => {
    await follow(started, { states: {} });
    await follow(cancelled);
    const board = jira.board(REF);
    expect(board.moves).toEqual([]);
    expect(board.comments[0]?.body).toContain('Now: cancelled by a person');
  });
});

describe('what a person is told', () => {
  it('tells once that the text changed, and never of its own comment or move', async () => {
    await follow(started);
    await follow(waiting, { facts: PUBLISHED, states: { review: '5' } });
    await follow(waiting, { facts: PUBLISHED });
    expect(said.join()).not.toMatch(/changed|closed/);
    jira.board(REF).say('Please use green.');
    await follow(waiting, { facts: PUBLISHED });
    await follow(waiting, { facts: PUBLISHED });
    expect(said.filter((line) => line.includes('changed'))).toHaveLength(1);
  });

  it('tells once that somebody closed it', async () => {
    await follow(started);
    jira.edit(REF, { open: false });
    await follow(started);
    await follow(started);
    expect(said.filter((line) => line.includes('closed it'))).toHaveLength(1);
  });

  it('only reads without a yes to writing', async () => {
    await follow(started, { writes: false });
    expect(written()).toBe(0);
    // A later yes brings the open job's ticket up to date.
    await follow(started);
    expect(jira.board(REF).comments).toHaveLength(1);
  });

  it('says what a token may not do, and asks no more until something moves', async () => {
    jira.readOnly = true;
    await follow(started);
    expect(said).toEqual([expect.stringContaining('needs the scope write:jira-work')]);
    const before = written();
    await follow(started);
    expect(written()).toBe(before);
  });

  it('writes nothing where customers could see it', async () => {
    jira = new FakeJira([ISSUE], { kind: 'service_desk' });
    await follow(started);
    expect(written()).toBe(0);
    expect(said).toEqual([expect.stringContaining('customers may see')]);
  });
});

describe('a ticket that is not where it was', () => {
  it('is left alone, and told once, when it moved to another project', async () => {
    await follow(started);
    jira.moved.set(REF, 'HELP-7');
    jira.add(sampleIssue('HELP-7'));
    const before = written();
    expect(await follow(waiting, { facts: PUBLISHED })).toBe(false);
    expect(await follow(waiting, { facts: PUBLISHED })).toBe(false);
    // What is over is not read again, and still not written.
    expect(await follow(done, { facts: PUBLISHED })).toBe(false);
    expect(written()).toBe(before);
    expect(said.filter((line) => line.includes('another key now'))).toHaveLength(2);
  });

  it('is told once when nobody can read it any more', async () => {
    await follow(started);
    jira.moved.set(REF, 'GONE-1');
    await follow(waiting);
    await follow(waiting);
    expect(said.filter((line) => line.includes('no such project or ticket'))).toHaveLength(1);
  });
});

describe('TicketMemory', () => {
  it('knows nothing of another job about the same ticket, or from a broken file', async () => {
    const memory = await TicketMemory.open(home, projects[0]);
    await memory.begin(started, 'site', READ);
    const first = await memory.read(started);
    expect(await memory.read(newJob(REF, new Date('2027-01-01')))).toBeUndefined();
    await memory.note(started, { shown: 'x', refused: true });
    expect(await memory.read(started)).toEqual({ ...first, shown: 'x', refused: true });
    const [project = ''] = await readdir(join(home, 'jira'));
    const file = join(home, 'jira', project, 'jira-abc-12.json');
    expect(await readFile(file, 'utf8')).not.toContain('Greet');
    await writeFile(file, '{"mark":');
    expect(await memory.read(started)).toBeUndefined();
  });

  it('is the same for every way to write the path of a project', async () => {
    await (await TicketMemory.open(home, projects[0])).begin(started, 'site', READ);
    const ways = [join(projects[1], '..', 'one'), `${projects[0]}/`];
    // The IDE and a terminal write the letter of a drive differently.
    if (process.platform === 'win32') {
      ways.push(projects[0].replace(/^[A-Z]/i, (letter) => letter.toLowerCase()));
      ways.push(projects[0].replace(/^[A-Z]/i, (letter) => letter.toUpperCase()));
    }
    for (const way of ways) {
      expect(await (await TicketMemory.open(home, way)).read(started)).toBeDefined();
    }
  });

  it('lets one command at a time at a ticket, and the other waits', async () => {
    await follow(started);
    const memory = await TicketMemory.open(home, projects[0]);
    let second: Promise<boolean> | undefined;
    await memory.locked(started.id, async () => {
      second = follow(waiting);
      await new Promise((done_) => setTimeout(done_, 300));
      expect(jira.board(REF).status).toBe('3');
    });
    expect(await second).toBe(true);
    expect(jira.board(REF).status).toBe('4');
  });

  it('says in words that the disk refuses', async () => {
    await writeFile(join(home, 'jira'), 'no folder');
    const memory = await TicketMemory.open(home, projects[0]);
    await expect(memory.begin(started, 'site', READ)).rejects.toBeInstanceOf(FactoryError);
    await expect(memory.locked(started.id, () => Promise.resolve())).rejects.toBeInstanceOf(
      FactoryError,
    );
  });
});

it('takes only tickets of its project into an address', async () => {
  const place = { site: FAKE_SITE, project: 'ABC' };
  const board = new JiraBoard({ place, account: FAKE_ACCOUNT, fetch: jira.fetch });
  const { signal } = new AbortController();
  await expect(async () =>
    board.comment('XYZ-1/../..', { mark: 'm', id: undefined }, 'x', signal),
  ).rejects.toBeInstanceOf(InboundSourceError);
  expect(jira.calls).toEqual([]);
});
