// A run as the IDE starts it: the command line behind the channel, with the fake runner.

import { EventEmitter } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { panelSide, type FromProgram } from '#spine/panel-channel.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import {
  folder,
  home,
  repo,
  spine,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import { recordingPath, type Recording } from '#spine/testing/runner-contract.ts';

useSampleFactory();

const ID = 'issue-5';

/** The IDE's end: answers the plan with yes, and keeps what it hears. */
class Panel extends EventEmitter {
  connected = true;
  readonly said: string[] = [];
  readonly asked: string[] = [];
  readonly #yes: boolean;

  constructor(yes: boolean) {
    super();
    this.#yes = yes;
  }

  send(message: FromProgram, done: (error: Error | null) => void): void {
    done(null);
    if ('say' in message) {
      this.said.push(message.say);
      return;
    }
    if (!('ask' in message)) return;
    this.asked.push(message.ask);
    setImmediate(() => this.emit('message', { answer: this.#yes, id: message.id }));
  }

  disconnect(): void {
    this.connected = false;
    this.emit('disconnect');
  }
}

async function start(recording: Recording, yes = true) {
  await spine.create(5);
  const panel = new Panel(yes);
  const stop = new AbortController();
  const side = panelSide(panel, () => {
    stop.abort();
  });
  const runner = new FakeRunner(recordingPath(recording), fakeAgents({}).act);
  const auth = new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' });
  // A run up to the spec needs no more of the adapters.
  const wiring = {
    claude: { auth, models: new FakeClaudeModels(), runner },
    boxes: new FakeBoxes(),
    xypeHome: home,
    signal: stop.signal,
    watch: new Map(),
    host: () => Promise.resolve(new MemoryCodeHost()),
    ...side.questions,
  } as unknown as FactoryWiring;
  const io = { out: side.say, err: side.say, interactive: true, cwd: repo, wiring };
  return { panel, runner, ended: main(['run', ID], io) };
}

const working = (runner: FakeRunner): Promise<void> =>
  vi.waitFor(
    () => {
      expect(runner.runs).toHaveLength(1);
    },
    { timeout: 20_000 },
  );

describe('a run behind the panel', { timeout: 60_000 }, () => {
  it('goes from the plan to the spec’s approval without a terminal', async () => {
    const { panel, ended } = await start('success');
    expect(await ended).toBe(0);
    expect(panel.asked).toEqual([`Run ${ID} until it needs you? [y/N] `]);
    expect(panel.said.at(-1)).toBe(`${ID}\tspec-approval\twaiting-human`);
  });

  it('pays for nothing without a yes', async () => {
    const { panel, runner, ended } = await start('success', false);
    expect(await ended).toBe(0);
    expect(runner.runs).toEqual([]);
    expect(panel.said.at(-1)).toBe('Nothing ran.');
  });

  it.each([
    ['the person stops it', (panel: Panel) => panel.emit('message', { stop: true })],
    [
      'the IDE is closed',
      (panel: Panel) => {
        panel.disconnect();
      },
    ],
  ])('ends clean when %s, and can go on', async (_, act) => {
    const { panel, runner, ended } = await start('slow');
    await working(runner);
    act(panel);
    expect(await ended).toBe(1);
    expect(await folder.read(ID, 'run.lock')).toBeUndefined();
    const { stage, status } = await spine.get(ID);
    expect([stage, status]).toEqual(['intake', 'active']);
  });
});
