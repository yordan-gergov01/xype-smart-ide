import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import {
  decide,
  hook,
  paidHosts,
  placeFrom,
  writeRefusal,
} from '#pack/hooks/stage-guard-policy.mjs';
import {
  BLANKED_VARIABLES,
  FIXED_DENY,
  PackError,
  SHELL_TOOLS,
  STAGE_GUARD_HOOK,
  stageGuard,
} from '#pack/index.ts';

// The hook's policy module is its own seam: Claude Code talks to it through stdin and the
// exit code, which the process tests below cover; the table tests call it directly.
const work = mkdtempSync(join(tmpdir(), 'xype-guard-'));
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const REPO = join(work, 'repo');
mkdirSync(join(REPO, '.factory', 'jobs'), { recursive: true });
const PLACE = {
  worktree: REPO,
  home: join(work, 'home'),
  configDir: join(work, 'home', '.claude'),
  packDir: join(work, 'pack'),
  windows: process.platform === 'win32',
};

const call = (tool: string, input: Record<string, unknown>): ReturnType<typeof decide> =>
  decide({ tool_name: tool, tool_input: input, cwd: REPO }, PLACE);

const canLink = ((): boolean => {
  try {
    symlinkSync(join(REPO, '.factory', 'jobs'), join(REPO, 'jobs-link'), 'junction');
    return true;
  } catch {
    return false;
  }
})();

describe('file tools', () => {
  it.each([
    ['.factory/jobs/issue-1/job.json'],
    ['sub/.factory/x.md'],
    ['.git/hooks/pre-commit'],
    ['.claude/settings.json'],
    ['.claude/settings.local.json'],
    ['.claude/hooks/guard.mjs'],
    ['.mcp.json'],
    ['.env'],
    ['deploy/env/.env.local'],
  ])('refuses writing %s', (file) => {
    for (const tool of ['Edit', 'Write']) {
      expect(call(tool, { file_path: file }).allow).toBe(false);
    }
  });

  it('keeps writes and reads inside the worktree', () => {
    for (const file of [
      join(work, 'home', '.gitconfig'),
      join(PLACE.packDir, 'src/x.mjs'),
      join(PLACE.home, '.claude/settings.json'),
      '../outside.txt',
    ]) {
      expect(call('Write', { file_path: file }).allow).toBe(false);
      expect(call('Read', { file_path: file }).allow).toBe(false);
    }
    expect(call('Grep', { pattern: 'token', path: PLACE.home }).allow).toBe(false);
  });

  it('refuses network and device paths before touching them', () => {
    for (const file of [
      '\\\\localhost\\C$\\Users\\u\\.claude\\x',
      '//host/share/x',
      '\\\\?\\C:\\x',
    ]) {
      expect(call('Read', { file_path: file }).allow).toBe(false);
      expect(call('Write', { file_path: file }).allow).toBe(false);
    }
  });

  it('refuses a stream of a file, and protected names in any case on every system', () => {
    const files = ['zz/.git::$DATA', 'zz/.git::$INDEX_ALLOCATION/config', 'a.ts:x', 'C:.git'];
    for (const file of [...files, 'zz/.GIT/config', 'zz/.MCP.json', 'x/.Factory/a', 'a/.ENV']) {
      for (const windows of [true, false]) {
        const payload = { tool_name: 'Write', tool_input: { file_path: file } };
        expect(decide(payload, { ...PLACE, windows }).allow, file).toBe(false);
        expect(writeRefusal(file, { ...PLACE, windows }), file).toBeTypeOf('string');
      }
    }
    expect(call('Write', { file_path: join(REPO, 'src', 'a.ts') }).allow).toBe(true);
  });

  it('refuses names Windows would shorten by dropping a trailing dot or space', () => {
    for (const file of ['.factory./jobs/1/job.json', '.git./hooks/x', '.mcp.json.', 'a /b.ts']) {
      expect(call('Write', { file_path: file }).allow).toBe(false);
    }
    expect(call('Read', { file_path: '.env.' }).allow).toBe(false);
    expect(call('Write', { file_path: './src/../src/app.ts' }).allow).toBe(true);
  });

  it('checks every path field and refuses one it cannot read', () => {
    const both = { file_path: 'ok.ipynb', notebook_path: '.factory/jobs/1/job.json' };
    expect(call('Write', both).allow).toBe(false);
    expect(call('Edit', {}).allow).toBe(false);
    expect(call('Write', { file_path: '' }).allow).toBe(false);
    expect(call('Write', { file_path: 3 }).allow).toBe(false);
  });

  it.each([['src/app.ts'], ['app.factory.ts'], ['.env.example'], ['.claude/rules/x.md']])(
    'allows writing %s',
    (file) => {
      expect(call('Write', { file_path: file }).allow).toBe(true);
    },
  );

  it('refuses reading secrets and searching outside, allows the rest', () => {
    expect(call('Read', { file_path: '.env' }).allow).toBe(false);
    expect(call('Read', {}).allow).toBe(false);
    expect(call('Grep', { pattern: 'x', glob: '.env*' }).allow).toBe(false);
    expect(call('Glob', { pattern: 'C:/Users/u/.claude/**' }).allow).toBe(false);
    expect(call('Glob', { pattern: '/home/u/**' }).allow).toBe(false);
    expect(call('Glob', { pattern: '../**' }).allow).toBe(false);
    expect(call('Glob', { pattern: '{..,src}/**/*' }).allow).toBe(false);
    expect(call('Glob', { pattern: '{src,C:/Users}/**' }).allow).toBe(false);
    expect(call('Read', { file_path: '.factory/jobs/issue-1/spec.md' }).allow).toBe(true);
    expect(call('Grep', { pattern: '^/api' }).allow).toBe(true);
    expect(call('Glob', { pattern: '**/*.ts' }).allow).toBe(true);
  });

  it.skipIf(!canLink)('follows a link into .factory', () => {
    expect(call('Write', { file_path: 'jobs-link/issue-1/job.json' }).allow).toBe(false);
  });

  it('compares paths without case on Windows', () => {
    const place = { ...PLACE, windows: true };
    const payload = { tool_name: 'Write', tool_input: { file_path: 'X/.FACTORY/a' } };
    expect(decide(payload, place).allow).toBe(false);
  });
});

describe('every other tool', () => {
  it.each([
    ['Bash', { command: 'npm test' }],
    ['PowerShell', { command: 'dir' }],
    ['Monitor', { command: 'npm test' }],
    ['NotebookEdit', { notebook_path: 'a.ipynb' }],
    ['Task', { prompt: 'x' }],
    ['WebFetch', { url: 'https://example.invalid/docs', prompt: 'x' }],
    ['mcp__claude-artifacts__publish_files', { files: [] }],
    ['mcp__other__run', { command: 'test' }],
    ['SomeNewTool', { file_path: 'src/app.ts' }],
  ])('refuses %s', (tool, input) => {
    expect(call(tool, input).allow).toBe(false);
  });

  it('lets an agent name a command of the box', () => {
    expect(call('mcp__box__run', { name: 'test', words: ['/src/a.test.ts'] }).allow).toBe(true);
  });
});

describe('files a command changed in the box', () => {
  it('may be written only where the agent itself may write', () => {
    for (const file of ['src/a.ts', '.env.example', 'package-lock.json']) {
      expect(writeRefusal(file, PLACE)).toBeUndefined();
    }
    for (const file of ['.git/config', '.factory/checks.sh', '../x', '.mcp.json', 'a/.env']) {
      expect(writeRefusal(file, PLACE)).toBeTypeOf('string');
    }
  });
});

describe('paid model APIs', () => {
  const hosts = (file: string): string[] => paidHosts(file);
  const packList = fileURLToPath(new URL('./hooks/paid-api-hosts.txt', import.meta.url));
  const repoList = fileURLToPath(new URL('../../../tools/paid_api_hosts.txt', import.meta.url));

  it("keeps the pack's copy of the list in sync with the repository's", () => {
    expect(hosts(packList)).toEqual(hosts(repoList));
  });

  it('refuses any tool whose input names a paid endpoint, in any case', () => {
    for (const host of hosts(packList)) {
      const upper = host.toUpperCase();
      expect(call('mcp__box__run', { name: 'test', words: [upper] }).allow).toBe(false);
      expect(call('Write', { file_path: 'a.ts', content: `https://${host}/v1` }).allow).toBe(false);
    }
    expect(call('Write', { file_path: 'a.ts', content: 'https://example.invalid' }).allow).toBe(
      true,
    );
  });

  it('refuses an empty or missing list, so the hook fails closed', () => {
    const empty = join(work, 'empty-hosts.txt');
    writeFileSync(empty, '# nothing\n');
    expect(() => paidHosts(empty)).toThrow();
    expect(() => paidHosts(join(work, 'no-such-list.txt'))).toThrow();
  });
});

describe('the hook', () => {
  it('fails closed on anything it cannot read', () => {
    for (const raw of ['', 'not json', '[]', '{}', '{"tool_name":"Bash"}', '{"tool_name":1}']) {
      expect(hook(raw, PLACE).code).toBe(2);
    }
    expect(hook('{"tool_name":"Bash","tool_input":{}}', PLACE).code).toBe(2);
  });

  it('needs an absolute worktree', () => {
    expect(() => placeFrom([])).toThrow();
    expect(() => placeFrom(['--worktree', 'repo'])).toThrow();
    expect(placeFrom(['--worktree', REPO]).worktree).toBe(REPO);
  });

  it('runs as a process: exit 2 with a reason that never repeats the call', () => {
    const run = (
      input: string,
      args = ['--worktree', REPO],
    ): { status: number | null; stderr: string } => {
      const done = spawnSync(process.execPath, [STAGE_GUARD_HOOK, ...args], {
        input,
        encoding: 'utf8',
      });
      return { status: done.status, stderr: done.stderr };
    };
    const secret = 'echo x > .factory/jobs/issue-77/job.json';
    const denied = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: secret } }));
    expect(denied.status).toBe(2);
    expect(denied.stderr).toMatch(/XYPE stage guard/);
    expect(denied.stderr).not.toMatch(/issue-77/);
    expect(run('garbage').status).toBe(2);
    const allowed = JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'a.ts' } });
    expect(run(allowed)).toEqual({ status: 0, stderr: '' });
    expect(run(allowed, []).status).toBe(2);
  });
});

describe('stageGuard', () => {
  it('builds settings with the absolute hook, the worktree and blanked variables', () => {
    const guard = stageGuard({ worktree: REPO });
    const settings = JSON.parse(guard.settings) as {
      disableAllHooks: boolean;
      permissions: Record<string, string>;
      hooks: { PreToolUse: { matcher: string; hooks: { command: string; args: string[] }[] }[] };
      env: Record<string, string>;
    };
    expect(settings.disableAllHooks).toBe(false);
    expect(settings.permissions.disableBypassPermissionsMode).toBe('disable');
    const entry = settings.hooks.PreToolUse[0];
    expect(entry?.matcher).toBe('*');
    expect(entry?.hooks[0]).toMatchObject({
      command: process.execPath,
      args: [STAGE_GUARD_HOOK, '--worktree', REPO],
    });
    expect(guard.settings).not.toMatch(/CLAUDE_PROJECT_DIR/);
    for (const name of BLANKED_VARIABLES) expect(settings.env[name]).toBe('');
    expect(guard.deny).toEqual(FIXED_DENY);
    for (const tool of SHELL_TOOLS) expect(FIXED_DENY).toContain(tool);
  });

  it('refuses relative paths, a missing hook, or a hook that lets everything through', () => {
    expect(() => stageGuard({ worktree: 'repo' })).toThrow(PackError);
    expect(() => stageGuard({ worktree: REPO, node: 'node' })).toThrow(PackError);
    const missing = join(work, 'no-such-hook.mjs');
    expect(() => stageGuard({ worktree: REPO, hookFile: missing })).toThrow(PackError);
    const open = join(work, 'open-hook.mjs');
    writeFileSync(open, 'process.exitCode = 0;\n');
    expect(() => stageGuard({ worktree: REPO, hookFile: open })).toThrow(PackError);
  });

  it('keeps every fixed rule a single argument that is not a flag', () => {
    for (const rule of FIXED_DENY) expect(rule).toMatch(/^[A-Z][A-Za-z]*(\(.+\))?$/);
  });
});
