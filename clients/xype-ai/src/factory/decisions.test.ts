import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  FsJobStore,
  JobFolder,
  mergeTarget,
  Spine,
  systemClock,
  type CodeHost,
  type FactoryWiring,
} from 'factory-spine';

import { decide, type Decision, type Outcome } from './decisions.ts';

const SPEC = '# feat: greet\n\nSay hello\u200B.\n';
const id = 'issue-5';
let root: string;
let spine: Spine;
let folder: JobFolder;
let questions: string[];
/** Runs while the person reads the question. */
let meanwhile: () => Promise<void>;

const no = (): Promise<never> => Promise.reject(new Error('not used'));

let host: Pick<CodeHost, 'name' | 'pull' | 'merge'> | undefined;

function take(decision: Decision, agrees = true): Promise<Outcome> {
  const wiring: FactoryWiring = {
    claude: undefined,
    gate: { run: no },
    xypeHome: join(root, 'home'),
    login: no,
    confirm: no,
    ask: no,
    signal: new AbortController().signal,
    watch: new Map(),
    issues: no,
    host: () => (host === undefined ? no() : Promise.resolve(host as CodeHost)),
    watchEvery: 0,
  };
  const person = {
    confirm: async (question: string) => {
      questions.push(question);
      await meanwhile();
      return agrees;
    },
  };
  return decide(root, decision, { wiring, person });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xype-panel-'));
  spine = new Spine(new FsJobStore(root), systemClock);
  folder = new JobFolder(root);
  questions = [];
  host = undefined;
  meanwhile = () => Promise.resolve();
  await spine.create(5);
});

afterEach(() => rm(root, { recursive: true, force: true }));

async function waitForApproval(): Promise<void> {
  await folder.write(id, 'spec.md', SPEC);
  await spine.send(id, { type: 'intake.accepted' });
  await spine.send(id, { type: 'spec.written' });
}

const stage = async (): Promise<string> => (await spine.get(id)).stage;

describe('approving a spec', () => {
  beforeEach(waitForApproval);

  it('approves the text the page showed, once the person agrees', async () => {
    const approve = { kind: 'approve', id, seen: SPEC } as const;
    expect(await take(approve, false)).toEqual({ done: false, message: '' });
    expect(await stage()).toBe('spec-approval');
    expect(await take(approve)).toEqual({ done: true, message: 'issue-5\tbuild\tactive' });
    expect(questions).toHaveLength(2);
  });

  it('does not ask about a text the person did not see', async () => {
    const outcome = await take({ kind: 'approve', id, seen: '# feat: other\n' });
    expect(outcome.done).toBe(false);
    expect(outcome.message).toContain('changed while you read it');
    expect(questions).toHaveLength(0);
    expect(await stage()).toBe('spec-approval');
  });

  it('refuses a text that changes while the question is open', async () => {
    meanwhile = async () => {
      await folder.write(id, 'spec.md', `${SPEC}More.\n`);
    };
    const outcome = await take({ kind: 'approve', id, seen: SPEC });
    expect(outcome.done).toBe(false);
    expect(await stage()).toBe('spec-approval');
  });

  it('refuses every decision while a job runs', async () => {
    await writeFile(folder.path(id, 'run.lock'), '1\n');
    const all: Decision[] = [
      { kind: 'approve', id, seen: SPEC },
      { kind: 'send-back', id, text: 'x' },
      { kind: 'cancel', id },
      { kind: 'resume', id },
      { kind: 'merge', id, seen: '' },
      { kind: 'record-merge', id },
    ];
    for (const decision of all) {
      const outcome = await take(decision);
      expect(outcome.done).toBe(false);
      expect(outcome.message).toContain('issue-5 is running');
    }
    expect(await stage()).toBe('spec-approval');
  });

  it("sends the spec back with the person's words", async () => {
    expect(await take({ kind: 'send-back', id, text: '  ' })).toMatchObject({ done: false });
    expect(questions).toHaveLength(0);
    const outcome = await take({ kind: 'send-back', id, text: 'Say it\nin Bulgarian.' });
    expect(outcome).toEqual({ done: true, message: 'issue-5\tspec\tactive' });
    const notes = await readFile(folder.path(id, 'owner-notes.md'), 'utf8');
    expect(notes).toContain('Say it\nin Bulgarian.');
  });
});

describe('the other decisions', () => {
  it('answers only the questions the page showed', async () => {
    const seen = 'DECISION: needs-info\n\n## Questions\n\n1. Which language?\n';
    await folder.write(id, 'intake.md', seen);
    await spine.send(id, { type: 'intake.needs-info' });
    const text = 'Bulgarian.';
    const stale = await take({ kind: 'answer', id, seen: 'other', text });
    expect(stale.message).toContain('changed while you read it');
    expect(await take({ kind: 'answer', id, seen, text })).toMatchObject({ done: true });
    expect((await spine.get(id)).status).toBe('active');
  });

  it('cancels only after a yes, and says why it refuses', async () => {
    expect(await take({ kind: 'cancel', id }, false)).toEqual({ done: false, message: '' });
    expect((await spine.get(id)).status).toBe('active');
    expect((await take({ kind: 'resume', id })).message).toContain('does not need a human');
    expect((await take({ kind: 'merge', id, seen: '' })).message).toBe(
      'issue-5 has no pull request that waits',
    );
    // `cancel` cleans up the job's worktree, so it opens the project's worktrees.
    expect(await take({ kind: 'cancel', id })).toMatchObject({ done: true });
    expect((await spine.get(id)).status).toBe('rejected');
  });
});

describe('merging', () => {
  const pull = {
    number: 7,
    url: 'https://github.com/sample/repo/pull/7',
    head: 'a'.repeat(40),
    into: 'master',
  };
  let state: 'open' | 'merged';
  let head: string;

  beforeEach(async () => {
    await waitForApproval();
    await spine.decide(id, { type: 'spec.approved' });
    await spine.send(id, { type: 'build.done' });
    await spine.send(id, { type: 'gate.passed', band: 'low' });
    await spine.send(id, { type: 'review.passed' });
    await spine.send(id, { type: 'risk.assessed', band: 'low' });
    await spine.send(id, { type: 'pr.opened' });
    await folder.write(id, 'pull.json', JSON.stringify(pull));
    state = 'open';
    head = pull.head;
    host = {
      name: 'github.com/sample/repo',
      pull: () => Promise.resolve({ ...pull, head, state }),
      merge: () => {
        state = 'merged';
        return Promise.resolve();
      },
    };
  });

  const merge = (seen = mergeTarget(pull)): Decision => ({ kind: 'merge', id, seen });

  it('asks with the pull request the page showed, then merges and records it', async () => {
    expect(await take(merge(), false)).toEqual({ done: false, message: '' });
    expect(state).toBe('open');
    expect(await take(merge())).toEqual({ done: true, message: 'issue-5\tmerge\tdone' });
    expect(questions.at(-1)).toContain(`${pull.url} at commit ${pull.head} into master`);
    expect(state).toBe('merged');
  });

  it('merges no other pull request or commit than the page showed', async () => {
    const outcome = await take(merge(mergeTarget({ ...pull, head: 'b'.repeat(40) })));
    expect(outcome.message).toContain('changed while you read it');
    expect(questions).toHaveLength(0);
    expect(state).toBe('open');
  });

  it('refuses while the record of the job is held, and says why', async () => {
    await folder.write(id, 'integrity-hold.txt', 'jobs/issue-5/pull.json\n');
    const outcome = await take(merge());
    expect(outcome.message).toContain('an earlier step changed jobs/issue-5/pull.json');
    expect(questions).toHaveLength(0);
    expect(state).toBe('open');
  });

  it('passes on everything the command says about a merge made elsewhere', async () => {
    state = 'merged';
    head = 'b'.repeat(40);
    const outcome = await take({ kind: 'record-merge', id });
    expect(outcome.done).toBe(true);
    expect(outcome.message).toContain('commits the evidence does not cover');
  });
});
