import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { RunnerAbortedError, RunnerError, RunnerRefusedError } from '#spine/errors.ts';
import type { ClaudeRunner, StageRun } from '#spine/runner.ts';
import type { ToolUse } from '#spine/tool-use.ts';

export type Recording =
  | 'success'
  | 'max-turns'
  | 'budget'
  | 'failed'
  | 'no-result'
  | 'api-key'
  | 'no-init'
  | 'work-before-init'
  | 'no-source'
  | 'malformed-result'
  | 'two-results'
  | 'grandchild'
  | 'shell'
  | 'no-box'
  | 'no-tools'
  | 'slow'
  | 'repeats';

export function recordingPath(name: Recording): string {
  return fileURLToPath(new URL(`./recordings/${name}.jsonl`, import.meta.url));
}

export const SAMPLE_STAGE: StageRun = {
  prompt: 'Write the spec for the job as out/spec.md.',
  model: 'claude-opus-5-5',
  permissionMode: 'acceptEdits',
  allowedTools: ['Read', 'Write(./out/spec.md)'],
  disallowedTools: ['WebFetch'],
  maxTurns: 10,
  maxBudgetUsd: 1,
  cwd: process.cwd(),
};

/** Well under the pause these recordings hold, with room to start processes on a busy machine. */
const STOPPED_MS = 8000;

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `ClaudeRunner` must have; `make` returns one that replays `recording`. */
export function runnerContract(name: string, make: (recording: Recording) => ClaudeRunner): void {
  describe(`${name} (ClaudeRunner contract)`, () => {
    it('returns the metadata of a finished session', async () => {
      expect(await make('success').run(SAMPLE_STAGE, live())).toEqual({
        sessionId: '00000000-0000-4000-8000-000000000001',
        claudeCodeVersion: '9.9.9-synthetic',
        subtype: 'success',
        isError: false,
        numTurns: 3,
        durationMs: 1234,
        estimatedCostUsd: 0.0123,
        // Of both models the session used.
        tokens: { input: 105, output: 26, cacheRead: 3007, cacheWrite: 408 },
      });
    });

    it('says nothing of tokens when the session does not', async () => {
      expect(await make('budget').run(SAMPLE_STAGE, live())).not.toHaveProperty('tokens');
    });

    it('tells of each request that had to be made again, by a fixed word', async () => {
      const busy: string[] = [];
      await make('success').run(SAMPLE_STAGE, live(), undefined, (why) => busy.push(why));
      expect(busy).toEqual(['overloaded', 'overloaded', 'other']);
    });

    it('tells of the tools as they are used, never what is in them', async () => {
      const uses: ToolUse[] = [];
      await make('success').run(SAMPLE_STAGE, live(), (use) => uses.push(use));
      expect(uses.map(({ call, ...use }) => [use, call.length])).toEqual([
        [{ tool: 'Edit', path: 'src/a.ts' }, 64],
        [{ tool: 'mcp__box__run', command: 'test' }, 64],
        [{ tool: 'Grep', path: 'src' }, 64],
      ]);
    });

    it.each([
      ['max-turns', 'error_max_turns'],
      ['budget', 'error_max_budget_usd'],
    ] as const)('returns a %s stop as an error result, not a throw', async (recording, subtype) => {
      const result = await make(recording).run(SAMPLE_STAGE, live());
      expect(result).toMatchObject({ isError: true, subtype });
    });

    it.each(['no-result', 'malformed-result', 'two-results'] as const)(
      'fails a session with %s',
      async (recording) => {
        await expect(make(recording).run(SAMPLE_STAGE, live())).rejects.toThrow(RunnerError);
      },
    );

    refusals(make);
    tools(make);
  });
}

function refusals(make: (recording: Recording) => ClaudeRunner): void {
  describe('refusals and stops', () => {
    it.each(['no-init', 'no-source'] as const)(
      'refuses a session that does not prove the sign-in (%s)',
      async (recording) => {
        await expect(make(recording).run(SAMPLE_STAGE, live())).rejects.toThrow(RunnerRefusedError);
      },
    );

    it('stops a session that works before its init message, at once', async () => {
      const started = Date.now();
      await expect(make('work-before-init').run(SAMPLE_STAGE, live())).rejects.toThrow(
        RunnerRefusedError,
      );
      expect(Date.now() - started).toBeLessThan(STOPPED_MS);
    });

    it('stops a session that would bill an API key', async () => {
      const started = Date.now();
      await expect(make('api-key').run(SAMPLE_STAGE, live())).rejects.toThrow(RunnerRefusedError);
      expect(Date.now() - started).toBeLessThan(STOPPED_MS);
    });

    it('refuses a stage with an argument that looks like a flag', async () => {
      const stage = { ...SAMPLE_STAGE, allowedTools: ['--dangerously-skip-permissions'] };
      await expect(make('success').run(stage, live())).rejects.toThrow(RunnerRefusedError);
    });

    it('stops before and during a run when aborted', async () => {
      const before = new AbortController();
      before.abort();
      await expect(make('success').run(SAMPLE_STAGE, before.signal)).rejects.toThrow(
        RunnerAbortedError,
      );
      const during = new AbortController();
      const started = Date.now();
      setTimeout(() => {
        during.abort();
      }, 300);
      await expect(make('slow').run(SAMPLE_STAGE, during.signal)).rejects.toThrow(
        RunnerAbortedError,
      );
      expect(Date.now() - started).toBeLessThan(STOPPED_MS);
    });
  });
}

function tools(make: (recording: Recording) => ClaudeRunner): void {
  it('stops a session that has a shell, does not name its tools, or has no box it needs', async () => {
    for (const recording of ['shell', 'no-tools'] as const) {
      await expect(make(recording).run(SAMPLE_STAGE, live())).rejects.toThrow(RunnerRefusedError);
    }
    const boxed = { ...SAMPLE_STAGE, box: { command: process.execPath, args: ['server'] } };
    await expect(make('no-box').run(boxed, live())).rejects.toThrow(RunnerRefusedError);
    expect((await make('no-box').run(SAMPLE_STAGE, live())).subtype).toBe('success');
    expect((await make('success').run(boxed, live())).subtype).toBe('success');
  });
}
