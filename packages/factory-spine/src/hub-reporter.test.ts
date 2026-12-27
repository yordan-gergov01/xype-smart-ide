import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EventOutbox } from '#spine/event-outbox.ts';
import { HubReporter } from '#spine/hub-reporter.ts';
import { HubSender } from '#spine/hub-sender.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { Spine } from '#spine/spine.ts';
import { sampleEvent } from '#spine/testing/event-sink-contract.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { removeTestDir } from '#spine/testing/git-repo.ts';
import { MemoryEventSink } from '#spine/testing/memory-event-sink.ts';
import { MemoryJobStore } from '#spine/testing/memory-job-store.ts';

const live = (): AbortSignal => new AbortController().signal;

let home: string;
let sink: MemoryEventSink;
let ticks: number;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  sink = new MemoryEventSink();
  ticks = 0;
});

afterEach(() => removeTestDir(home));

/** A new command: its own reporter and spine over the same files. */
function command(store = new MemoryJobStore()) {
  const outbox = new EventOutbox(home, 'hub a');
  const folder = new JobFolder(home);
  const sender = new HubSender({ outbox, sink, ticks: () => ticks });
  const reporter = new HubReporter({ repository: 'Acme/Shop', folder, sender });
  return { sender, outbox, spine: new Spine(store, new FakeClock(), reporter), store };
}

const types = (): string[] =>
  sink.stored.map((event) => ('name' in event ? event.name : event.type));

describe('HubReporter', () => {
  it('reports a job as it moves', async () => {
    const { spine, sender, outbox } = command();
    await spine.create(5);
    await spine.send('issue-5', { type: 'intake.accepted' });
    await sender.finish(1000);
    expect(types()).toEqual(['job.created', 'intake.accepted']);
    expect(sink.stored[1]).toMatchObject({
      type: 'job.transition',
      seq: 1,
      actor: 'spine',
      job: { repository: 'acme/shop', issue: 5 },
      left: { stage: 'intake', status: 'active' },
      entered: { stage: 'spec', status: 'active' },
    });
    expect(await outbox.counts()).toEqual({ waiting: 0, refused: 0 });
  });

  it('reports nothing for a refused event', async () => {
    const { spine, sender } = command();
    await spine.create(5);
    await expect(spine.send('issue-5', { type: 'build.done' })).rejects.toThrow();
    await sender.finish(1000);
    expect(types()).toEqual(['job.created']);
  });

  it('never makes the job wait for the hub', async () => {
    sink.gate = new Promise(() => undefined);
    const { spine, sender, outbox } = command();
    await spine.create(5);
    const job = await spine.send('issue-5', { type: 'intake.accepted' });
    expect(job.stage).toBe('spec');
    const started = performance.now();
    await sender.finish(50);
    expect(performance.now() - started).toBeLessThan(2000);
    expect((await outbox.counts()).waiting).toBe(2);
  });

  it('keeps events while the hub is away and sends them in a later command, in order', async () => {
    sink.trouble = 'unreachable';
    const first = command();
    await first.spine.create(5);
    await first.spine.send('issue-5', { type: 'intake.accepted' });
    await first.sender.finish(1000);
    // It rests after a failure instead of trying at every event.
    expect(sink.sends).toHaveLength(1);
    sink.trouble = undefined;
    const second = command(first.store);
    await second.spine.send('issue-5', { type: 'spec.written' });
    await second.sender.finish(1000);
    expect(types()).toEqual(['job.created', 'intake.accepted', 'spec.written']);
  });

  it('tries again after a rest, but not with a refused sign-in', async () => {
    sink.trouble = 'unreachable';
    const { spine, sender } = command();
    await spine.create(5);
    await sender.finish(1000);
    ticks += 30_000;
    sink.trouble = 'sign-in';
    await spine.create(6);
    await sender.finish(1000);
    ticks += 1e9;
    await spine.create(7);
    await sender.finish(1000);
    expect(sink.sends).toHaveLength(2);
  });

  it('sets only the refused event aside, and tries it again when asked', async () => {
    const { spine, sender } = command();
    sink.trouble = 'unreachable';
    for (const issue of [1, 2, 3]) await spine.create(issue);
    await sender.finish(1000);
    sink.trouble = undefined;
    sink.refuses = (event) => event.job.issue === 2;
    const later = command().sender;
    expect(await later.sync(live())).toMatchObject({ sent: 2, refused: 1, waiting: 0 });
    expect(sink.stored.map((event) => event.job.issue)).toEqual([1, 3]);
    // The hub was updated.
    sink.refuses = () => false;
    expect(await command().sender.sync(live())).toMatchObject({ sent: 1, refused: 0 });
    expect(sink.stored.map((event) => event.job.issue)).toEqual([1, 3, 2]);
  });

  it('loses and repeats nothing when several commands send at once', async () => {
    sink.trouble = 'unreachable';
    const first = command();
    for (let issue = 1; issue <= 40; issue += 1) await first.spine.create(issue);
    await first.sender.finish(1000);
    sink.trouble = undefined;
    const others = [command(), command(), command()];
    await Promise.all(others.map(({ sender }) => sender.sync(live())));
    expect(sink.stored).toHaveLength(40);
    expect(await first.outbox.counts()).toEqual({ waiting: 0, refused: 0 });
  });

  it('reports an opened pull request even when its number cannot be read', async () => {
    const { spine, sender, store } = command();
    await spine.create(5);
    await store.update('issue-5', (job) => ({ ...job, stage: 'pr' }));
    await spine.send('issue-5', { type: 'pr.opened' });
    await sender.finish(1000);
    expect(types()).toEqual(['job.created', 'pr.opened']);
    expect(sink.stored[1]).not.toHaveProperty('pr');
  });

  it('sends more than one batch', async () => {
    sink.trouble = 'unreachable';
    const { spine, sender } = command();
    for (let issue = 1; issue <= 130; issue += 1) await spine.create(issue);
    await sender.finish(1000);
    sink.trouble = undefined;
    sink.sends.length = 0;
    expect((await sender.sync(live())).sent).toBe(130);
    expect(sink.sends).toEqual([100, 30]);
  });

  it('lets the job go on when events cannot be saved', async () => {
    await writeFile(join(home, 'hub-outbox'), 'a file in the way');
    const { spine, sender } = command();
    await spine.create(5);
    expect((await spine.send('issue-5', { type: 'intake.accepted' })).stage).toBe('spec');
    await sender.finish(1000);
    expect(sink.sends).toEqual([]);
  });
});

describe('EventOutbox', () => {
  it('keeps hubs apart, and only the event in a file', async () => {
    sink.trouble = 'unreachable';
    const { spine, sender } = command();
    await spine.create(5);
    await sender.finish(1000);
    expect((await new EventOutbox(home, 'hub b').counts()).waiting).toBe(0);
    const [account = ''] = await readdir(join(home, 'hub-outbox'));
    const [file = ''] = await readdir(join(home, 'hub-outbox', account));
    const text = await readFile(join(home, 'hub-outbox', account, file), 'utf8');
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([
      'at',
      'event_id',
      'job',
      'type',
    ]);
  });

  it('removes a broken file and ignores a half-written one', async () => {
    const outbox = new EventOutbox(home, 'hub a');
    sink.trouble = 'unreachable';
    const { spine, sender } = command();
    await spine.create(5);
    await sender.finish(1000);
    const [account = ''] = await readdir(join(home, 'hub-outbox'));
    const id = '00000000-0000-4000-8000-000000000000';
    const dir = join(home, 'hub-outbox', account);
    await writeFile(join(dir, `000000000000001-000001-${id}.json`), '{"half');
    await writeFile(join(dir, `000000000000002-000001-${id}.json.tmp`), '{"half');
    expect(await outbox.oldest(10)).toHaveLength(1);
    expect((await outbox.counts()).waiting).toBe(1);
  });

  it('steps over what is not a file', async () => {
    const { spine, sender, outbox } = command();
    sink.trouble = 'unreachable';
    await spine.create(5);
    await sender.finish(1000);
    const [account = ''] = await readdir(join(home, 'hub-outbox'));
    const name = '000000000000001-000001-00000000-0000-4000-8000-000000000000.json';
    await mkdir(join(home, 'hub-outbox', account, name));
    expect(await outbox.oldest(10)).toHaveLength(1);
  });

  it('takes no more events than its limit', async () => {
    const outbox = new EventOutbox(home, 'hub a', { max: 1 });
    await outbox.add(sampleEvent());
    await expect(outbox.add(sampleEvent())).rejects.toThrow('too many');
    expect((await outbox.counts()).waiting).toBe(1);
  });
});
