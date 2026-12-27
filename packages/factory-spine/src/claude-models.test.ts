import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ClaudeCliModels, modelsIn, type ClaudeModels } from '#spine/claude-models.ts';
import { ClaudeAuthError } from '#spine/errors.ts';
import { FakeClaudeModels, SAMPLE_MODELS } from '#spine/testing/fake-claude-models.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-claude-models.mjs', import.meta.url));
const cli = (mode: string, env: Record<string, string> = {}): ClaudeCliModels =>
  new ClaudeCliModels({ file: process.execPath, args: [FAKE, mode] }, env);
const live = (): AbortSignal => new AbortController().signal;

function contract(name: string, make: (works: boolean) => ClaudeModels): void {
  describe(`ClaudeModels contract: ${name}`, () => {
    it('lists each model once, by its full name', async () => {
      await expect(make(true).list(live())).resolves.toEqual(SAMPLE_MODELS);
    });

    it('fails with ClaudeAuthError when claude does not say, or when stopped first', async () => {
      await expect(make(false).list(live())).rejects.toBeInstanceOf(ClaudeAuthError);
      await expect(make(true).list(AbortSignal.abort())).rejects.toBeInstanceOf(ClaudeAuthError);
    });
  });
}

contract('ClaudeCliModels', (works) => cli(works ? 'ok' : 'refused'));
contract('FakeClaudeModels', (works) => new FakeClaudeModels(works ? SAMPLE_MODELS : 'broken'));

describe('ClaudeCliModels', () => {
  it.each(['old', 'silent'])('does not wait for a claude that is %s', async (mode) => {
    await expect(cli(mode).list(live())).rejects.toBeInstanceOf(ClaudeAuthError);
  });

  it('gives up on a claude that never answers, or that leaves a program behind', async () => {
    const stuck = new ClaudeCliModels({ file: process.execPath, args: [FAKE, 'stuck'] }, {}, 1500);
    await expect(stuck.list(live())).rejects.toBeInstanceOf(ClaudeAuthError);
    const started = Date.now();
    await expect(cli('leftover').list(live())).rejects.toBeInstanceOf(ClaudeAuthError);
    expect(Date.now() - started).toBeLessThan(15_000);
  });

  it('stops when the person does not wait', async () => {
    const stop = new AbortController();
    const list = cli('stuck').list(stop.signal);
    setTimeout(() => {
      stop.abort();
    }, 300);
    await expect(list).rejects.toBeInstanceOf(ClaudeAuthError);
  });

  it('drops billing variables before claude starts', async () => {
    await expect(cli('ok', { ANTHROPIC_API_KEY: 'sample' }).list(live())).resolves.toHaveLength(2);
  });

  it('needs an absolute path and survives a missing program', async () => {
    expect(() => new ClaudeCliModels({ file: 'claude', args: [] }, {})).toThrow(ClaudeAuthError);
    const missing = new ClaudeCliModels({ file: '/xype-no-such-folder/tool', args: [] }, {});
    await expect(missing.list(live())).rejects.toBeInstanceOf(ClaudeAuthError);
  });
});

describe('modelsIn', () => {
  const answer = (models: unknown, more: object = {}): string =>
    JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'xype-models', response: { models }, ...more },
    });

  it('passes over every other line', () => {
    for (const line of ['', '{', 'null', '{"type":"system"}', answer([], { request_id: 'x' })]) {
      expect(modelsIn(line)).toBeUndefined();
    }
  });

  it('takes the alias when an older claude gives no full name, and a long context', () => {
    const rows = [{ value: 'sonnet' }, { value: 'opus[1m]', description: 'x'.repeat(999) }, 1];
    const models = modelsIn(answer(rows));
    expect(models?.map(({ name }) => name)).toEqual(['sonnet', 'opus[1m]']);
    expect(models?.[1]?.about).toHaveLength(200);
  });

  it('keeps the default when no other row is that model', () => {
    const rows = [{ value: 'default', resolvedModel: 'claude-opus-6' }, { value: 'sonnet' }];
    expect(modelsIn(answer(rows))?.map(({ name }) => name)).toEqual(['sonnet', 'claude-opus-6']);
    expect(modelsIn(answer('none'))).toEqual([]);
  });
});
