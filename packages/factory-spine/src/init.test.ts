import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defaultConfig, overlayFiles } from 'factory-pack';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import {
  ConfigInvalidError,
  OverlayExistsError,
  OverlayIgnoredError,
  ProjectNotFoundError,
  UnsafePathError,
} from '#spine/errors.ts';
import { parseFactoryConfig } from '#spine/factory-config.ts';
import { initProject } from '#spine/init.ts';

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'xype-init-')));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const files = overlayFiles();
const read = (name: string): Promise<string> => readFile(join(root, name), 'utf8');

describe('init', () => {
  it('writes the overlay and makes git ignore the jobs', async () => {
    const written = await initProject(root, files);
    expect(written).toEqual([
      join(root, '.factory', 'config.json'),
      join(root, '.factory', 'checks.sh'),
      join(root, '.factory', 'install.sh'),
      join(root, '.factory', 'box.Dockerfile'),
      join(root, '.factory', 'box.json'),
      join(root, '.factory', 'deep-checks.sh'),
      join(root, '.factory', 'risk.json'),
      join(root, '.factory', 'README.md'),
      join(root, '.gitignore'),
    ]);
    expect(parseFactoryConfig(await read('.factory/config.json')).pack).toBe(defaultConfig().pack);
    expect(await read('.gitignore')).toMatch(/^\.factory\/jobs\/$/m);
    if (process.platform !== 'win32') {
      expect((await stat(join(root, '.factory', 'checks.sh'))).mode & 0o111).not.toBe(0);
    }
  });

  it('leaves an ignore line that is already there, and keeps the rest of the file', async () => {
    await writeFile(join(root, '.gitignore'), 'node_modules/\n/.factory/jobs\n');
    const written = await initProject(root, files);
    expect(written).not.toContain(join(root, '.gitignore'));
    expect(await read('.gitignore')).toBe('node_modules/\n/.factory/jobs\n');
  });

  it('appends after a last line without a newline', async () => {
    await writeFile(join(root, '.gitignore'), 'dist/');
    await initProject(root, files);
    expect(await read('.gitignore')).toMatch(/^dist\/\n\n# XYPE[^\n]*\n\.factory\/jobs\/\n$/);
  });

  it('refuses, writing nothing, when an overlay file exists', async () => {
    await mkdir(join(root, '.factory'));
    await writeFile(join(root, '.factory', 'checks.sh'), 'mine');
    await expect(initProject(root, files)).rejects.toThrow(OverlayExistsError);
    expect(await read('.factory/checks.sh')).toBe('mine');
    await expect(stat(join(root, '.factory', 'config.json'))).rejects.toThrow();
    await expect(stat(join(root, '.gitignore'))).rejects.toThrow();
  });

  it('refuses a missing project folder', async () => {
    await expect(initProject(join(root, 'nope'), files)).rejects.toThrow(ProjectNotFoundError);
  });

  it('keeps CRLF line endings when it appends', async () => {
    await writeFile(join(root, '.gitignore'), 'dist/\r\n');
    await initProject(root, files);
    expect(await read('.gitignore')).toBe(
      'dist/\r\n\r\n# XYPE factory jobs (specs, reviews, job state)\r\n.factory/jobs/\r\n',
    );
  });

  it('refuses, writing nothing, when .gitignore hides the whole overlay', async () => {
    await writeFile(join(root, '.gitignore'), '/.factory\n');
    await expect(initProject(root, files)).rejects.toThrow(OverlayIgnoredError);
    await expect(stat(join(root, '.factory'))).rejects.toThrow();
  });

  it('removes what it wrote when a later file fails, so init can run again', async () => {
    const broken = [
      ...files.slice(0, 1),
      { name: 'no-such-folder/x', content: 'x', executable: false },
    ];
    await expect(initProject(root, broken)).rejects.toThrow();
    await expect(stat(join(root, '.factory'))).rejects.toThrow();
    expect(await initProject(root, files)).toHaveLength(files.length + 1);
  });

  it('accepts a project behind a link, refuses a linked .factory or .gitignore', async (context) => {
    const elsewhere = join(root, 'elsewhere');
    await mkdir(elsewhere);
    const project = join(root, 'project');
    await mkdir(project);
    try {
      await symlink(elsewhere, join(project, '.factory'), 'junction');
    } catch {
      context.skip('links need rights this machine does not grant');
    }
    await expect(initProject(project, files)).rejects.toThrow(UnsafePathError);
    const linked = join(root, 'linked');
    await symlink(elsewhere, linked, 'junction');
    expect(await initProject(linked, files)).toHaveLength(files.length + 1);
    expect((await stat(join(elsewhere, '.factory', 'config.json'))).isFile()).toBe(true);
    await rm(join(project, '.factory'));
    await mkdir(join(project, '.gitignore'));
    await expect(initProject(project, files)).rejects.toThrow(UnsafePathError);
  });

  it('runs from the CLI and prints what it created', async () => {
    const out: string[] = [];
    const io = {
      out: (t: string) => out.push(t),
      err: () => undefined,
      interactive: false,
      cwd: root,
    };
    expect(await main(['init'], io)).toBe(0);
    expect(out).toHaveLength(files.length + 1);
    expect(await main(['init'], io)).toBe(1);
    expect(await main(['init', 'x'], io)).toBe(2);
  });

  it('writes a checks.sh that fails until the project fills it in', (context) => {
    const checks = files.find((f) => f.name === 'checks.sh');
    expect(checks?.executable).toBe(true);
    const sh = spawnSync('sh', ['-c', checks?.content ?? ''], { encoding: 'utf8' });
    if (sh.error !== undefined) context.skip('no sh on this machine');
    expect(sh.status).not.toBe(0);
  });
});

describe('config', () => {
  const valid = (): Record<string, unknown> =>
    JSON.parse(JSON.stringify(defaultConfig())) as Record<string, unknown>;
  const stages = (c: Record<string, unknown>): Record<string, Record<string, unknown>> =>
    c.stages as Record<string, Record<string, unknown>>;
  const stage = (c: Record<string, unknown>, name: string): Record<string, unknown> =>
    stages(c)[name] ?? {};

  it("accepts the pack's default", () => {
    const config = parseFactoryConfig(JSON.stringify(defaultConfig()));
    expect(config).toMatchObject({ parallelJobs: 3, reviewRounds: 2 });
    expect(config.stages.review.modelHighRisk).toBe('claude-opus-5-6');
    expect(config.stages.build.maxBudgetUsd).toBe(10);
  });

  it('lets the test writer work as the builder does in a config from before it', () => {
    const config = valid();
    delete stages(config).tests;
    const { tests, build } = parseFactoryConfig(JSON.stringify(config)).stages;
    expect(tests).toEqual(build);
  });

  it('has limits for a whole job, also in a config from before them', () => {
    const config = valid();
    const { job } = parseFactoryConfig(JSON.stringify(config));
    expect(job).toEqual({ maxTurns: 600, maxBudgetUsd: 60, maxMinutes: 480, maxCorrections: 3 });
    delete config.job;
    expect(parseFactoryConfig(JSON.stringify(config)).job).toEqual(job);
  });

  const broken: readonly [string, (c: Record<string, unknown>) => void][] = [
    ['an unknown field', (c) => (c.notes = 'x')],
    ['a missing field', (c) => delete c.stages],
    ['a bad pack version', (c) => (c.pack = '1.0')],
    ['too many parallel jobs', (c) => (c.parallel_jobs = 9)],
    ['three review rounds', (c) => (c.review_rounds = 3)],
    ['a fractional round', (c) => (c.review_rounds = 1.5)],
    ['a missing stage', (c) => delete stages(c).risk],
    ['an extra stage', (c) => (stages(c).deploy = stage(c, 'risk'))],
    ['a model that is a flag', (c) => (stage(c, 'spec').model = '--bare')],
    ['zero turns', (c) => (stage(c, 'spec').max_turns = 0)],
    ['a budget under a cent', (c) => (stage(c, 'spec').max_budget_usd = 0.001)],
    ['a budget with three decimals', (c) => (stage(c, 'spec').max_budget_usd = 1.234)],
    ['a high-risk model outside review', (c) => (stage(c, 'build').model_high_risk = 'x')],
    ['a job without a budget', (c) => (c.job = { max_turns: 5 })],
    ['endless corrections', (c) => (c.job = { ...(c.job as object), max_corrections: 11 })],
    ['an unknown stage field', (c) => (stage(c, 'build').prompt = 'x')],
  ];

  it.each(broken)('refuses %s', (_name, change) => {
    const config = valid();
    change(config);
    expect(() => parseFactoryConfig(JSON.stringify(config))).toThrow(ConfigInvalidError);
  });

  const verify = { address: 'https://a.example/', model: 'x', max_turns: 5, max_budget_usd: 1 };

  it('reads the address to verify at, and is valid without one', () => {
    expect(parseFactoryConfig(JSON.stringify(valid())).verify).toBeUndefined();
    const read = (address: string) =>
      parseFactoryConfig(JSON.stringify({ ...valid(), verify: { ...verify, address } })).verify;
    expect(read('https://a.example/')).toMatchObject({ address: 'https://a.example', maxTurns: 5 });
    expect(read('http://localhost:3000')?.address).toBe('http://localhost:3000');
  });

  it.each([
    'http://a.example',
    'https://me:pw@a.example',
    'https://a.example/app',
    'https://a.example?x=1',
    'file:///c:/x',
    'a.example',
    '',
    7,
  ])('refuses the address %s without repeating it', (address) => {
    const config = JSON.stringify({ ...valid(), verify: { ...verify, address } });
    expect(() => parseFactoryConfig(config)).toThrow(/verify\.address must/);
    expect(() => parseFactoryConfig(config)).not.toThrow(/pw@/);
  });

  it('refuses a verify block with unknown or missing fields', () => {
    for (const block of [{ ...verify, token: 'x' }, { address: verify.address }, 'x']) {
      const config = JSON.stringify({ ...valid(), verify: block });
      expect(() => parseFactoryConfig(config)).toThrow(ConfigInvalidError);
    }
  });

  it('refuses non-JSON and oversized files without quoting them', () => {
    expect(() => parseFactoryConfig('secret-ish {')).toThrow(/not JSON/);
    expect(() => parseFactoryConfig('secret-ish {')).not.toThrow(/secret-ish/);
    expect(() => parseFactoryConfig(' '.repeat(70_000))).toThrow(/too large/);
  });
});
