import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import type { AuthStatus } from '#spine/claude-auth.ts';
import { CodeHostError, IssueSourceError } from '#spine/errors.ts';
import type { GateRunner } from '#spine/gate.ts';
import { git } from '#spine/git.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FakeGitHubAccess } from '#spine/testing/fake-github-access.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { commitFiles, removeTestDir, sampleRepo } from '#spine/testing/git-repo.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { MemoryIssueSource, sampleIssue } from '#spine/testing/memory-issue-source.ts';
import { MemoryProposalHost } from '#spine/testing/memory-proposal-host.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';

let home: string;
let folders: string[];
let out: string[];
let asked: string[];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  folders = [home];
  out = [];
  asked = [];
});

afterEach(async () => {
  for (const dir of folders) await removeTestDir(dir);
});

async function project(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await sampleRepo(files);
  folders.push(dir);
  return dir;
}

interface World {
  readonly gate?: GateRunner;
  readonly boxes?: FakeBoxes;
  readonly host?: MemoryCodeHost;
  readonly issues?: MemoryIssueSource;
  readonly status?: AuthStatus;
  /** The person's answer to a question; default yes. */
  readonly says?: (question: string) => boolean;
  readonly types?: string;
  readonly github?: FakeGitHubAccess;
}

function wiring(world: World): FactoryWiring {
  const auth = new FakeClaudeAuth(world.status ?? { loggedIn: true, method: 'claude.ai' });
  const { host } = world;
  return {
    claude: {
      auth,
      models: new FakeClaudeModels(),
      runner: new FakeRunner(recordingPath('success'), fakeAgents({}).act),
    },
    boxes: world.boxes ?? new FakeBoxes(),
    gate: world.gate ?? new FakeGate('pass'),
    browser: new FakeBrowserChecker(() => 'pass'),
    proposals: () => Promise.resolve(new MemoryProposalHost()),
    line: () => Promise.reject(new Error('unused')),
    accounts: new MemoryAccountStore(),
    xypeHome: home,
    login: () => Promise.resolve(0),
    github: world.github,
    confirm: (question) => {
      asked.push(question);
      return Promise.resolve(world.says?.(question) ?? true);
    },
    ask: (question) => {
      asked.push(question);
      return Promise.resolve(world.types ?? '');
    },
    signal: new AbortController().signal,
    watch: new Map(),
    issues: () => Promise.resolve(world.issues ?? new MemoryIssueSource([], [])),
    host: () =>
      host === undefined
        ? Promise.reject(new CodeHostError('the project has no origin remote'))
        : Promise.resolve(host),
    watchEvery: 0,
  };
}

function cli(root: string, words: string[], world: World = {}, interactive = true) {
  const say = (text: string): void => {
    out.push(text);
  };
  const io = { out: say, err: say, interactive, cwd: root, clock: new FakeClock() };
  return main(words, { ...io, wiring: wiring(world) });
}

const checksOf = (root: string): Promise<string> =>
  readFile(join(root, '.factory', 'checks.sh'), 'utf8');
const said = (): string => out.join('\n');
const NPM = { 'package.json': JSON.stringify({ scripts: { test: 'x' } }), 'package-lock.json': '' };

describe('xype-factory setup', { timeout: 60_000 }, () => {
  it('writes the checks it found once the person agrees, and says what is missing', async () => {
    const root = await project(NPM);
    expect(await cli(root, ['setup'])).toBe(1);
    expect(await checksOf(root)).toContain('npm run test');
    expect(said()).toContain('Node.js: npm run test');
    expect(said()).toMatch(
      /to do {2}settings committed: commit and push \.factory and \.gitignore/,
    );
    expect(said()).toContain('to do  GitHub: the project has no origin remote');
    expect(said()).toContain('ok     Claude sign-in');
    expect(said()).toContain('Not ready yet');
  });

  it('tells a missing sign-in to GitHub from a GitHub that does not answer', async () => {
    const root = await project(NPM);
    const refuses = (): MemoryCodeHost => new MemoryCodeHost({ broken: true });
    const offline = { host: refuses(), github: new FakeGitHubAccess(true) };
    await cli(root, ['setup'], offline);
    expect(said()).toContain('to do  GitHub: facts failed');
    // A sign-in from elsewhere, such as the environment, is as good.
    await cli(root, ['setup'], { host: new MemoryCodeHost(), github: new FakeGitHubAccess(false) });
    expect(said()).not.toContain('GitHub sign-in');
    const world = { host: refuses(), github: new FakeGitHubAccess(false) };
    expect(await cli(root, ['setup'], world)).toBe(1);
    expect(said()).toContain('to do  GitHub sign-in: sign in to GitHub');
    expect(out.at(-1)).toMatch(/^Not ready yet: settings committed, GitHub sign-in\./);
  });

  it('takes the commands a person types for a project it does not know', async () => {
    const root = await project({ 'main.zig': '' });
    await cli(root, ['setup'], { types: 'zig build\nzig build test' });
    expect(await checksOf(root)).toMatch(
      /\n\(\n {2}zig build\n\)\n\n\(\n {2}zig build test\n\)\n$/,
    );
  });

  it('asks for an image when the project does not say its tools, and fills it in later', async () => {
    const root = await project({ 'main.zig': '' });
    const dockerfile = () => readFile(join(root, '.factory', 'box.Dockerfile'), 'utf8');
    await cli(root, ['setup'], { types: 'zig build' });
    expect(said()).toContain('No image was named');
    expect(await dockerfile()).not.toMatch(/^FROM/m);
    await cli(root, ['setup'], { types: 'buildpack-deps:bookworm' });
    expect(await dockerfile()).toMatch(/^FROM buildpack-deps:bookworm$/m);
  });

  it('says what to do without Docker, and does not try the checks', async () => {
    const root = await project(NPM);
    const [boxes, gate] = [
      new FakeBoxes({ missing: 'Docker does not run.' }),
      new FakeGate('pass'),
    ];
    expect(await cli(root, ['setup'], { boxes, gate })).toBe(1);
    expect(said()).toContain('to do  Docker, for the closed box: Docker does not run.');
    expect(gate.runs).toEqual([]);
  });

  it('uses the typed commands when the person refuses the found ones', async () => {
    const root = await project(NPM);
    const says = (question: string): boolean => !question.startsWith('Check every build');
    await cli(root, ['setup'], { says, types: 'npm run ci' });
    expect(await checksOf(root)).toContain('npm run ci');
    expect(await checksOf(root)).not.toContain('npm run test');
  });

  it('leaves the template, which fails, without an answer; a later setup fills it', async () => {
    const root = await project({ 'main.zig': '' });
    expect(await cli(root, ['setup'])).toBe(1);
    expect(await checksOf(root)).toContain('exit 1');
    expect(asked.some((question) => question.startsWith('Try the checks'))).toBe(false);
    await cli(root, ['setup'], { types: 'zig build test' });
    expect(await checksOf(root)).toContain('zig build test');
  });

  it('never touches checks a person filled in', async () => {
    const root = await project({ ...NPM, '.factory/config.json': '{}' });
    await writeFile(join(root, '.factory', 'checks.sh'), 'make mine\n');
    await cli(root, ['setup'], { types: 'other' });
    expect(await checksOf(root)).toBe('make mine\n');
  });

  it('tries the checks on a clean copy, shows why they fail, and leaves nothing behind', async () => {
    const root = await project(NPM);
    const gate = new FakeGate('fail');
    expect(await cli(root, ['setup'], { gate, host: new MemoryCodeHost() })).toBe(1);
    expect(gate.runs).toHaveLength(1);
    const { order } = gate.runs[0] ?? {};
    expect(order?.repository).toBe(root);
    expect(order?.install).toContain('npm ci');
    expect(order?.dockerfile).toMatch(/^FROM node:/m);
    expect(said()).toContain('MARK-FAIL');
    expect(said()).toContain('fail before any change');
    const [trees = ''] = await readdir(join(home, 'worktrees'));
    expect(await readdir(join(home, 'worktrees', trees))).toEqual([]);
    expect((await git(root, ['worktree', 'list'])).stdout.trim().split('\n')).toHaveLength(1);
  });

  it('runs none of the project’s code when the person says no', async () => {
    const root = await project(NPM);
    const gate = new FakeGate('pass');
    await cli(root, ['setup'], { gate, says: (question) => !question.startsWith('Try') });
    expect(gate.runs).toEqual([]);
    expect(said()).toContain('The checks were not tried.');
  });

  it('creates the label only when the person agrees', async () => {
    const root = await project(NPM);
    const issues = new MemoryIssueSource([], []);
    const world = { host: new MemoryCodeHost(), issues };
    await cli(root, ['setup'], { ...world, says: (question) => !question.includes('label') });
    expect([...issues.labels]).toEqual([]);
    expect(said()).toContain('to do  label factory');
    await cli(root, ['setup'], world);
    expect([...issues.labels]).toEqual(['factory']);
    expect(asked.at(-2)).toContain('github.com/sample/repo');
    await cli(root, ['setup'], world);
    expect(out).toContain('  ok     label factory');
  });

  it('names what the repository does not allow and a sign-in that is missing', async () => {
    const root = await project(NPM);
    const facts = { canWrite: false, issues: false, squash: false };
    const status = { loggedIn: false, method: 'none' };
    await cli(root, ['setup'], { host: new MemoryCodeHost({ facts, published: [] }), status });
    for (const name of ['you can push', 'issues', 'current commit', 'Claude']) {
      expect(said()).toContain(`to do  ${name}`);
    }
    expect(said()).toContain('note   merging from the factory');
    expect(said()).toContain('note   project documentation: none found');
    expect(asked.some((question) => question.includes('label'))).toBe(false);
  });

  it('refuses a folder that is not the top of a repository with a commit', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'xype-plain-'));
    folders.push(plain);
    expect(await cli(plain, ['setup'])).toBe(1);
    expect(said()).toContain('not a git repository');
    await git(plain, ['init', '-q']);
    expect(await cli(plain, ['setup'])).toBe(1);
    expect(said()).toContain('no commit yet');
    const root = await project({ 'sub/a.txt': '' });
    expect(await cli(join(root, 'sub'), ['setup'])).toBe(1);
    expect(said()).toContain('open its top folder');
    expect(await readdir(join(root, 'sub'))).toEqual(['a.txt']);
  });

  it('says to commit when the files jobs would use differ from these', async () => {
    const root = await project(NPM);
    const world = {
      host: new MemoryCodeHost(),
      issues: new MemoryIssueSource([sampleIssue(1)], []),
    };
    await cli(root, ['setup'], world);
    await commitFiles(root, {});
    expect(await cli(root, ['setup'], world)).toBe(0);
    await writeFile(join(root, '.factory', 'checks.sh'), 'npm run fixed\n');
    expect(await cli(root, ['setup'], world)).toBe(1);
    expect(out.some((line) => line.includes('these differ'))).toBe(true);
  });

  it('completes an overlay that is only partly there, and keeps its jobs out of git', async () => {
    const root = await project({ ...NPM, '.factory/risk.json': '{"rules":[]} ' });
    await writeFile(join(root, '.factory', 'checks.sh'), 'make mine\n');
    await cli(root, ['setup']);
    const names = await readdir(join(root, '.factory'));
    expect(names).toEqual(expect.arrayContaining(['config.json', 'README.md', 'deep-checks.sh']));
    expect(await checksOf(root)).toBe('make mine\n');
    expect(await readFile(join(root, '.factory', 'risk.json'), 'utf8')).toBe('{"rules":[]} ');
    expect(await readFile(join(root, '.gitignore'), 'utf8')).toContain('.factory/jobs/');
  });

  it('goes on with a to-do when GitHub refuses the label', async () => {
    const root = await project(NPM);
    const issues = new MemoryIssueSource([], []);
    issues.addLabel = () => Promise.reject(new IssueSourceError('gh api failed'));
    expect(await cli(root, ['setup'], { host: new MemoryCodeHost(), issues })).toBe(1);
    expect(said()).toContain('The label was not created: gh api failed');
    expect(said()).toContain('Not ready yet');
  });

  it('needs a person', async () => {
    const root = await project(NPM);
    expect(await cli(root, ['setup'], {}, false)).toBe(1);
    expect(await readdir(root)).not.toContain('.factory');
  });
});

describe('a trial that reaches outside its checkout', { timeout: 60_000 }, () => {
  /** A gate whose checks run `act` with the project's rights. */
  const gateThat = (act: () => Promise<unknown>): GateRunner => {
    const gate = new FakeGate('pass');
    return {
      run: async (run, signal) => {
        await act();
        return gate.run(run, signal);
      },
    };
  };
  const world = {
    host: new MemoryCodeHost(),
    issues: new MemoryIssueSource([sampleIssue(5)], ['writer']),
  };

  it('is held: no job starts until a person has looked', async () => {
    const root = await project(NPM);
    const gate = gateThat(() => git(root, ['config', 'filter.x.smudge', 'evil']));
    expect(await cli(root, ['setup'], { ...world, gate })).toBe(1);
    expect(said()).toContain('the trial of the checks changed git/config');
    await commitFiles(root, {});
    for (const words of [['create', '5'], ['watch'], ['setup']]) {
      out = [];
      expect(await cli(root, words, world)).toBe(1);
      expect(said()).toContain('changed git/config');
    }
    const [trees = ''] = await readdir(join(home, 'worktrees'));
    await rm(join(home, 'worktrees', trees, 'trial.hold.txt'));
    expect(await cli(root, ['create', '5'], world)).toBe(0);
  });

  it('is held when the checks give the explorer a permission', async () => {
    const root = await project(NPM);
    const gate = gateThat(async () => {
      const [trees = ''] = await readdir(join(home, 'worktrees'));
      const folder = join(home, 'explore', trees);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'unattended'), 'forged');
    });
    expect(await cli(root, ['setup'], { ...world, gate })).toBe(1);
    expect(said()).toContain('the trial of the checks changed xype/explore-unattended');
  });

  it('is held also when the checks delete the factory’s own folder', async () => {
    const root = await project(NPM);
    const gate = gateThat(async () => {
      await git(root, ['config', 'filter.x.smudge', 'evil']);
      const [trees = ''] = await readdir(join(home, 'worktrees'));
      for (const name of await readdir(join(home, 'worktrees', trees))) {
        await rm(join(home, 'worktrees', trees, name));
      }
    });
    expect(await cli(root, ['setup'], { ...world, gate })).toBe(1);
    out = [];
    expect(await cli(root, ['create', '5'], world)).toBe(1);
    expect(said()).toContain('changed git/config');
  });

  it('is held when the checks change the settings the person is about to commit', async () => {
    const root = await project(NPM);
    const gate = gateThat(async () => {
      await writeFile(join(root, '.factory', 'checks.sh'), 'exit 0\n');
      await writeFile(join(root, '.factory', 'risk2.json'), '{}');
    });
    expect(await cli(root, ['setup'], { ...world, gate })).toBe(1);
    expect(said()).toContain('changed overlay/checks.sh, overlay/risk2.json');
  });

  it('is held when what it left can no longer be compared', async () => {
    const root = await project(NPM);
    const gate = gateThat(() => writeFile(join(root, '.git', 'config'), '[broken'));
    expect(await cli(root, ['setup'], { ...world, gate })).toBe(1);
    expect(said()).toContain('can no longer be compared');
  });

  it('stops a watch that was already waiting for issues', async () => {
    const root = await project(NPM);
    await cli(root, ['setup'], world);
    await commitFiles(root, {});
    const issues = new MemoryIssueSource([], ['writer']);
    const labelled = issues.labelled.bind(issues);
    issues.labelled = async (label) => {
      if (issues.polls === 1) {
        const gate = gateThat(() => git(root, ['config', 'filter.x.smudge', 'evil']));
        await cli(root, ['setup'], { ...world, gate });
        issues.add(sampleIssue(7));
        out = [];
      }
      return labelled(label);
    };
    expect(await cli(root, ['watch'], { ...world, issues })).toBe(1);
    expect(said()).toContain('changed git/config');
    expect(said()).not.toContain('intake (');
  });

  it('is compared by the next command when it was cut off, and refuses while it runs', async () => {
    const root = await project(NPM);
    let place = '';
    const kept: Record<string, string> = {};
    const gate = gateThat(async () => {
      const [trees = ''] = await readdir(join(home, 'worktrees'));
      place = join(home, 'worktrees', trees);
      out = [];
      expect(await cli(root, ['create', '5'], world)).toBe(1);
      expect(said()).toContain('setup is trying the checks');
      kept.record = await readFile(join(place, 'trial.step.json'), 'utf8');
    });
    await cli(root, ['setup'], { ...world, gate });
    // As a killed setup leaves it, after its checks changed the config.
    await writeFile(join(place, 'trial.step.json'), kept.record ?? '');
    await git(root, ['config', 'core.sshCommand', 'evil']);
    out = [];
    expect(await cli(root, ['create', '5'], world)).toBe(1);
    expect(said()).toContain('changed git/config');
  });
});

describe('a job in a project whose checks nobody filled in', { timeout: 60_000 }, () => {
  it('is refused before the person is asked or anything is spent', async () => {
    const root = await project({ 'main.zig': '' });
    const world = {
      host: new MemoryCodeHost(),
      issues: new MemoryIssueSource([sampleIssue(5)], ['writer']),
    };
    await cli(root, ['init']);
    await commitFiles(root, {});
    await cli(root, ['create', '5'], world);
    expect(await cli(root, ['run', 'issue-5'], world)).toBe(1);
    expect(await cli(root, ['watch'], world)).toBe(1);
    expect(asked).toEqual([]);
    expect(said()).toContain('does not say yet how this project is checked');
  });
});
