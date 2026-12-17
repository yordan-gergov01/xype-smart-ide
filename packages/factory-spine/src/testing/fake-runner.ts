import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

import { RunnerAbortedError, RunnerError } from '#spine/errors.ts';
import {
  checkStageRun,
  type ClaudeRunner,
  type StageResult,
  type StageRun,
} from '#spine/runner.ts';
import { SessionReader } from '#spine/stream-json.ts';

interface FakeLine {
  readonly type?: unknown;
  readonly ms?: unknown;
}

/**
 * Replays recorded sessions in-process with the real parser. Spine tests use it; it
 * passes the same runner contract as the process adapter. `recordingFor` picks the
 * recording per run, and `runs` keeps every stage it was asked to run.
 */
export class FakeRunner implements ClaudeRunner {
  readonly runs: StageRun[] = [];
  readonly #recordingFor: (stage: StageRun) => string;

  constructor(recordingFor: string | ((stage: StageRun) => string)) {
    this.#recordingFor = typeof recordingFor === 'string' ? () => recordingFor : recordingFor;
  }

  async run(stage: StageRun, signal: AbortSignal): Promise<StageResult> {
    checkStageRun(stage);
    if (signal.aborted) throw new RunnerAbortedError('the stage run was stopped before it began');
    this.runs.push(stage);
    const reader = new SessionReader();
    const text = await readFile(this.#recordingFor(stage), 'utf8');
    for (const line of text.split('\n')) {
      const fake = parseFake(line);
      if (fake?.type === 'fake_exit') break;
      if (fake?.type === 'fake_pause') {
        await sleep(typeof fake.ms === 'number' ? fake.ms : 0, undefined, { signal }).catch(() => {
          throw new RunnerAbortedError('the stage run was stopped');
        });
        continue;
      }
      reader.accept(line);
    }
    if (reader.result === undefined) throw new RunnerError('the recording has no result');
    return reader.result;
  }
}

function parseFake(line: string): FakeLine | undefined {
  if (!line.includes('"fake_')) return undefined;
  try {
    return JSON.parse(line) as FakeLine;
  } catch {
    return undefined;
  }
}
