import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { BOX_TOOL, FIXED_DENY, stageGuard } from 'factory-pack';
import { describe, expect, it } from 'vitest';
import { CLAUDE } from 'xype-config';

import { BILLING_VARIABLES, childEnv, ClaudeProcessRunner } from '#spine/claude-process-runner.ts';
import { RunnerError, RunnerRefusedError } from '#spine/errors.ts';
import { LineSplitter } from '#spine/line-splitter.ts';
import { claudeArgs, type StageRun } from '#spine/runner.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import {
  SAMPLE_STAGE,
  recordingPath,
  runnerContract,
  type Recording,
} from '#spine/testing/runner-contract.ts';

const FAKE_CLAUDE = fileURLToPath(new URL('./testing/fake-claude.mjs', import.meta.url));
const BASE_ENV = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
/** Windows would look for a program in the working folder first. */
const LOOKUP = process.platform === 'win32' ? { NoDefaultCurrentDirectoryInExePath: '1' } : {};
const live = (): AbortSignal => new AbortController().signal;

function fakeProcess(recording: Recording, env: Record<string, string> = {}): ClaudeProcessRunner {
  return new ClaudeProcessRunner({
    executable: { file: process.execPath, args: [FAKE_CLAUDE, recordingPath(recording)] },
    env: { ...BASE_ENV, ...env },
    graceMs: 500,
  });
}

runnerContract('FakeRunner', (recording) => new FakeRunner(recordingPath(recording)));
runnerContract('ClaudeProcessRunner with the fake claude', (recording) => fakeProcess(recording));

const BILLING_NAMES = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'anthropic_api_key',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'AWS_BEARER_TOKEN_BEDROCK',
];

describe('ClaudeProcessRunner', () => {
  it('never hands billing variables to claude', async () => {
    const env = Object.fromEntries(BILLING_NAMES.map((name) => [name, 'not-a-real-value']));
    expect((await fakeProcess('success', env).run(SAMPLE_STAGE, live())).subtype).toBe('success');
  });

  it('never hands code-host credentials to claude', () => {
    const names = ['GH_TOKEN', 'GITHUB_TOKEN', 'gh_enterprise_token', 'GITHUB_ENTERPRISE_TOKEN'];
    const env = Object.fromEntries(names.map((name) => [name, 'not-a-real-value']));
    expect(childEnv({ ...env, PATH: '/usr/bin', GH_PAGER: '' })).toEqual({
      ...LOOKUP,
      PATH: '/usr/bin',
      GH_PAGER: '',
    });
  });

  it('hands no sign-in for another tool to an agent, and Claude its own', () => {
    const withheld = ['NPM_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'DB_PASSWORD', 'OPENAI_API_KEY'];
    const more = ['DATABASE_URL', 'Azure_Client_Secret', 'SENTRY_DSN', 'PGPASSWORD', 'MYSQL_PWD'];
    const kept = [
      'PATH',
      'MAX_THINKING_TOKENS',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'KEYBOARD',
      'NODE_OPTIONS',
      'APPDATA',
    ];
    const all = [...withheld, ...more, ...kept].map((name) => [name, 'not-a-real-value']);
    const names = Object.keys(childEnv(Object.fromEntries(all) as Record<string, string>));
    expect(names.filter((name) => !(name in LOOKUP))).toEqual(kept);
  });

  it('agrees with the fake claude on which variables are billing variables', () => {
    for (const name of BILLING_NAMES) {
      expect(BILLING_VARIABLES.some((rule) => rule.test(name.toUpperCase()))).toBe(true);
      const run = spawnSync(process.execPath, [FAKE_CLAUDE, recordingPath('success'), '-p', 'x'], {
        env: { ...BASE_ENV, [name]: 'not-a-real-value' },
      });
      expect(run.status).toBe(2);
    }
  });

  it('finishes when a grandchild keeps the output pipe open', async () => {
    const started = Date.now();
    expect((await fakeProcess('grandchild').run(SAMPLE_STAGE, live())).subtype).toBe('success');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('refuses a relative executable or a launcher that needs a shell', () => {
    for (const file of ['claude', './claude.exe', 'C:/npm/claude.cmd', '/opt/npm/CLAUDE.BAT']) {
      expect(() => new ClaudeProcessRunner({ executable: { file, args: [] }, env: {} })).toThrow(
        RunnerRefusedError,
      );
    }
  });

  it('reports a command that cannot start, without its path', async () => {
    const runner = new ClaudeProcessRunner({
      executable: { file: '/xype-no-such-folder/not-claude', args: [] },
      env: {},
    });
    const failure: unknown = await runner.run(SAMPLE_STAGE, live()).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RunnerError);
    expect((failure as Error).message).toMatch(/could not start/);
    expect((failure as Error).message).not.toMatch(/xype-no-such-folder/);
  });

  it('keeps the end of stderr for local diagnosis only', async () => {
    const runner = new ClaudeProcessRunner({
      executable: { file: process.execPath, args: [FAKE_CLAUDE] },
      env: BASE_ENV,
    });
    const failure = (await runner
      .run(SAMPLE_STAGE, live())
      .catch((e: unknown) => e)) as RunnerError;
    expect(failure).toMatchObject({ exitCode: 2 });
    expect(failure.stderrTail).toMatch(/fake-claude: no recording|fake-claude:/);
    expect(failure.message).not.toMatch(/fake-claude:/);
    expect(JSON.stringify(failure)).not.toMatch(/fake-claude:/);
    expect(Object.keys(failure)).not.toContain('stderrTail');
  });
});

describe('stage runs', () => {
  const refused: readonly [string, Partial<Record<keyof StageRun, unknown>>][] = [
    ['an empty prompt', { prompt: '' }],
    ['a prompt that is a flag', { prompt: '--help' }],
    ['a long prompt', { prompt: 'x'.repeat(4001) }],
    ['a model that is a flag', { model: '--bare' }],
    ['a prompt file that is a flag', { systemPromptFile: '--x' }],
    ['bypassing permissions', { permissionMode: 'bypassPermissions' }],
    ['zero turns', { maxTurns: 0 }],
    ['a budget under a cent', { maxBudgetUsd: 0.001 }],
    ['a flag as a denied tool', { disallowedTools: ['-x'] }],
    ['a relative working folder', { cwd: 'repo' }],
  ];

  it.each(refused)('refuses %s', async (_name, patch) => {
    const stage = { ...SAMPLE_STAGE, ...patch } as StageRun;
    await expect(new FakeRunner(recordingPath('success')).run(stage, live())).rejects.toThrow(
      RunnerRefusedError,
    );
  });

  it('always adds the pack guard after the stage rules', () => {
    const guard = stageGuard({ worktree: SAMPLE_STAGE.cwd });
    const args = claudeArgs({ ...SAMPLE_STAGE, disallowedTools: [] }, guard);
    expect(args).toContain('--restricted');
    expect(args[args.indexOf('--settings') + 1]).toBe(guard.settings);
    expect(args).toContain('--strict-mcp-config');
    const denied = args.slice(args.indexOf('--disallowedTools') + 1);
    expect(denied.slice(0, FIXED_DENY.length)).toEqual(FIXED_DENY);
    const withStage = claudeArgs(SAMPLE_STAGE, guard);
    const tail = withStage.slice(withStage.indexOf('--disallowedTools') + 1);
    expect(tail.slice(0, 1 + FIXED_DENY.length)).toEqual(['WebFetch', ...FIXED_DENY]);
  });

  it('starts the box server, and allows its tool, only for a stage with a box', () => {
    const guard = stageGuard({ worktree: SAMPLE_STAGE.cwd });
    const plain = claudeArgs(SAMPLE_STAGE, guard);
    expect(plain).not.toContain('--mcp-config');
    expect(plain).not.toContain(BOX_TOOL);
    const box = { command: '/node', args: ['server.ts', 'x'] };
    const args = claudeArgs({ ...SAMPLE_STAGE, box }, guard);
    expect(JSON.parse(args[args.indexOf('--mcp-config') + 1] ?? '')).toEqual({
      mcpServers: { box },
    });
    expect(args.slice(args.indexOf('--allowedTools'))).toContain(BOX_TOOL);
  });

  it('passes every limit the fake claude checks', async () => {
    const stage = { ...SAMPLE_STAGE, maxBudgetUsd: 1.5, systemPromptFile: 'prompts/spec.md' };
    expect((await fakeProcess('success').run(stage, live())).isError).toBe(false);
  });
});

describe('LineSplitter', () => {
  it('joins chunks, strips CR and keeps a last line without a newline', () => {
    const lines: string[] = [];
    const splitter = new LineSplitter((line) => lines.push(line));
    splitter.push('{"a"');
    splitter.push(':1}\r\n{"b":2}\n{"c"');
    splitter.push(':3}');
    splitter.end();
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it('drops a line longer than the cap without holding it', () => {
    const lines: string[] = [];
    const splitter = new LineSplitter((line) => lines.push(line));
    splitter.push('x'.repeat(CLAUDE.maxLine + 10));
    splitter.push('y\nok\n');
    expect(lines).toEqual(['ok']);
    expect(splitter.dropped).toBe(1);
  });
});
