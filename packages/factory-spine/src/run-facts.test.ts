import { describe, expect, it } from 'vitest';

import {
  BoxError,
  BrowserCheckError,
  CodeHostError,
  GitError,
  JobLimitError,
  NotDeployedError,
  RunnerAbortedError,
  RunnerError,
  StageOutputError,
} from '#spine/errors.ts';
import {
  allBoxes,
  instructionsDigest,
  tokensOf,
  toolWord,
  troubleOf,
  versionOf,
} from '#spine/run-facts.ts';

const BOX = { installMs: 10, installed: true };

describe('the facts of a run', () => {
  it('adds up the tokens of every model, and says nothing when one is not known', () => {
    const one = {
      inputTokens: 1,
      outputTokens: 2,
      cacheReadInputTokens: 3,
      cacheCreationInputTokens: 4,
    };
    expect(tokensOf({ a: one, b: { ...one, inputTokens: 0 } })).toEqual({
      input: 1,
      output: 4,
      cacheRead: 6,
      cacheWrite: 8,
    });
    const strange = [{ a: one, b: { costUSD: 1 } }, { a: { ...one, inputTokens: '9' } }];
    for (const nothing of [undefined, null, 'text', {}, { a: 1 }, ...strange])
      expect(tokensOf(nothing)).toBeUndefined();
  });

  it('knows the tools an agent can have, and no other', () => {
    expect(['Read', 'Write', 'mcp__box__run', 'Bash', 'read'].map(toolWord)).toEqual([
      'read',
      'write',
      'command',
      undefined,
      undefined,
    ]);
  });

  it('gives the same instructions the same digest, and others another', () => {
    expect(instructionsDigest('Build.')).toMatch(/^[0-9a-f]{12}$/);
    expect(instructionsDigest('Build.')).toBe(instructionsDigest('Build.'));
    expect(instructionsDigest('Build!')).not.toBe(instructionsDigest('Build.'));
  });

  it('keeps a version only in the form of one', () => {
    expect(versionOf('2.1.353')).toBe('2.1.353');
    for (const text of [null, '', '2', '2.1 (src/a.ts)', '2.1.353\n'])
      expect(versionOf(text)).toBeUndefined();
  });

  it('adds up boxes, and says of their use only what is known', () => {
    expect(allBoxes([])).toBeUndefined();
    expect(allBoxes([BOX, { ...BOX, installed: false }])).toEqual({
      installMs: 20,
      installed: false,
    });
    const used = { ...BOX, peakMb: 50, cpuMs: 7, outOfMemory: false };
    expect(allBoxes([used, { ...used, peakMb: 90, outOfMemory: true }])).toEqual({
      installMs: 20,
      installed: true,
      peakMb: 90,
      cpuMs: 14,
      outOfMemory: true,
    });
    expect(allBoxes([used, BOX])).toEqual({ installMs: 20, installed: true });
  });

  it('calls only what failed outside the agents work a trouble', () => {
    const errors = [
      new BoxError('x'),
      new GitError('x'),
      new BrowserCheckError('x'),
      new NotDeployedError('x'),
      new CodeHostError('x'),
      new RunnerError('x'),
      new StageOutputError('x'),
      new JobLimitError('x'),
      new RunnerAbortedError('x'),
      new Error('x'),
    ];
    expect(errors.map(troubleOf)).toEqual([
      'docker',
      'git',
      'browser',
      undefined,
      'code-host',
      'claude',
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});
