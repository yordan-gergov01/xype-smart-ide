import { defaultConfig } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import {
  folder,
  home,
  repo,
  spine,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import type { EventType } from '#spine/transitions.ts';

useSampleFactory();

const ID = 'issue-5';

async function cli(command: string, yes = true, interactive = true) {
  const said: string[] = [];
  const asked: string[] = [];
  const wiring = {
    boxes: new FakeBoxes(),
    xypeHome: home,
    signal: new AbortController().signal,
    watch: new Map(),
    confirm: (question: string) => {
      asked.push(question);
      return Promise.resolve(yes);
    },
  } as unknown as FactoryWiring;
  const say = (text: string): number => said.push(text);
  const code = await main([command, ID], { out: say, err: say, interactive, cwd: repo, wiring });
  return { code, said: said.join('\n'), asked: asked.join('\n') };
}

async function sent(
  ...types: (
    | 'intake.accepted'
    | 'spec.written'
    | 'tests.written'
    | 'build.done'
    | 'gate.failed'
    | 'limit.reached'
  )[]
): Promise<void> {
  for (const type of types) await spine.send(ID, { type });
}
const last = async (): Promise<EventType | undefined> =>
  (await spine.get(ID)).history.at(-1)?.event as EventType | undefined;

describe('what a person decides about the limits', { timeout: 60_000 }, () => {
  it('shows what a job used and allows as much once more after a yes', async () => {
    await spine.create(5);
    expect((await cli('allow-more')).said).toContain('has not used up its limits');
    await folder.write(ID, 'base/config.json', JSON.stringify(defaultConfig()));
    await folder.write(ID, 'runs.jsonl', '{"agent":"intake","turns":600,"costUsd":4.1}\n');
    await sent('limit.reached');
    expect((await cli('resume')).said).toContain('allow-more');
    const no = await cli('allow-more', false);
    expect(no.said).toContain('600 of 600 turns, $4.10 of $60.00');
    expect(await last()).toBe('limit.reached');
    expect((await cli('allow-more', true, false)).code).toBe(1);
    const { code, said } = await cli('allow-more');
    expect([code, said.split('\n').at(-1)]).toEqual([0, `${ID}\tintake\tactive`]);
    expect(await last()).toBe('limit.raised');
  });

  it('runs failed checks again only while no build came of them', async () => {
    await spine.create(5);
    expect((await cli('check-again')).said).toContain('no failed checks');
    await sent('intake.accepted', 'spec.written');
    await spine.decide(ID, { type: 'spec.approved' });
    await sent('tests.written', 'build.done', 'gate.failed');
    const no = await cli('check-again', false);
    expect(no.asked).toContain('a stopped build made is dropped');
    expect(await last()).toBe('gate.failed');
    expect((await cli('check-again')).said).toBe(`${ID}\tgate\tactive`);
  });
});
