import { rm, writeFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { parsePull } from '#spine/code-host.ts';
import { CodeHostError, FactoryError } from '#spine/errors.ts';
import { gitValue } from '#spine/git.ts';
import { approveSpec, requestSpecChanges, specToApprove } from '#spine/owner-decisions.ts';
import { sampleAnswers, SAMPLE_CHANGES, SAMPLE_SPEC } from '#spine/testing/fake-agents.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import {
  agentsRun,
  approve,
  factory,
  folder,
  lines,
  live,
  repo,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';

useSampleFactory();

const BRANCH = 'factory/issue-5';
const pulled = async () => parsePull((await folder.read('issue-5', 'pull.json')) ?? '');

/** Runs issue 5 with a host whose `call` fails once at the pull request stage. */
async function cutOffAt(call: string) {
  const host = new MemoryCodeHost();
  const parts = await factory({ host });
  await spine.create(5);
  await parts.orchestrator.run('issue-5', live());
  await approve();
  host.failNext = call;
  await expect(parts.orchestrator.run('issue-5', live())).rejects.toBeInstanceOf(CodeHostError);
  return { ...parts, host };
}

// Real git on Windows is slow under a parallel test run.
describe('the pull request stage', { timeout: 120_000 }, () => {
  it('publishes the reviewed files as one commit with its evidence', async () => {
    const { job, host, trees } = await throughApproval({ gate: ['fail', 'pass'] });
    expect([job.stage, job.status]).toEqual(['merge', 'waiting-human']);
    const { head, number, url } = await pulled();
    expect(host.branches).toEqual(new Map([[BRANCH, head]]));
    const built = await trees.head(trees.place('issue-5'));
    const tree = (sha: string): Promise<string> => gitValue(repo, ['rev-parse', `${sha}^{tree}`]);
    expect(await tree(head)).toBe(await tree(built));
    expect(await gitValue(repo, ['rev-parse', `${head}^`])).toBe(await trees.projectHead());
    expect(await gitValue(repo, ['log', '-1', '--format=%s', head])).toBe('feat: sample change');
    expect(host.evidence.get(head)).toMatch(/^risk low, review round 1, evidence [0-9a-f]{16}$/);
    expect(number).toBe(1);
    expect(host.pulls[0]).toMatchObject({ into: 'master', title: 'feat: sample change' });
    const body = host.pulls[0]?.body ?? '';
    expect(body).toContain('Closes #5');
    expect(body).toContain('after 1 failed');
    expect(body).toBe(await folder.read('issue-5', 'evidence.md'));
    expect(lines.some((line) => line.includes(url))).toBe(true);
    expect(body).toContain(`about commit \`${head}\` only`);
    // Never green with the text of an earlier commit.
    expect(host.calls.indexOf('openPull')).toBeLessThan(host.calls.indexOf('confirmEvidence'));
  });

  it('goes on after a run that failed at any call, without running an agent again', async () => {
    const { orchestrator, host, runner } = await cutOffAt('push');
    const before = agentsRun(runner).length;
    for (const how of ['failNext', 'loseNext'] as const) {
      for (const call of ['push', 'openPull', 'confirmEvidence']) {
        expect(await spine.get('issue-5')).toMatchObject({ stage: 'pr', status: 'active' });
        host[how] = call;
        await expect(orchestrator.run('issue-5', live())).rejects.toBeInstanceOf(CodeHostError);
      }
    }
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(agentsRun(runner)).toHaveLength(before);
    expect(host.pulls).toHaveLength(1);
    expect(host.branches.get(BRANCH)).toBe((await pulled()).head);
  });

  it('goes on with a job whose checks ran before the reach was counted', async () => {
    const { orchestrator, host } = await cutOffAt('defaultBranch');
    await rm(folder.path('issue-5', 'read-first.md'));
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(host.pulls[0]?.body).toContain('Not counted for this job.');
  });

  it('pushes nothing from a base the host does not have', async () => {
    const host = new MemoryCodeHost({ published: [] });
    await expect(throughApproval({ host })).rejects.toThrow(FactoryError);
    expect(host.calls).not.toContain('push');
    expect((await spine.get('issue-5')).stage).toBe('pr');
  });

  it('leaves a branch alone that holds commits of someone else', async () => {
    const host = new MemoryCodeHost();
    host.branches.set(BRANCH, 'f'.repeat(40));
    await expect(throughApproval({ host })).rejects.toThrow(/did not push/);
    expect(host.pulls).toHaveLength(0);
  });

  it('publishes nothing when a part of the record is missing or was changed', async () => {
    const { orchestrator, host } = await cutOffAt('defaultBranch');
    const changes = [
      ['round-1/review-code.md', ''],
      ['round-1/review-tests.md', SAMPLE_CHANGES],
      ['spec.md', `${SAMPLE_SPEC}More.\n`],
      ['gate-head', `${'a'.repeat(40)}\n`],
      ['risk.md', 'BAND: low\n'],
    ] as const;
    for (const [name, text] of changes) {
      const kept = (await folder.read('issue-5', name)) ?? '';
      await folder.write('issue-5', name, text);
      const { stage, status } = await orchestrator.run('issue-5', live());
      expect([name, stage, status]).toEqual([name, 'pr', 'needs-human']);
      await folder.write('issue-5', name, kept);
      await spine.decide('issue-5', { type: 'resume' });
    }
    expect(host.branches.size).toBe(0);
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
  });

  it('publishes nothing once something changed, before the step or during it', async () => {
    const { orchestrator, host, trees } = await cutOffAt('defaultBranch');
    const contains = host.contains.bind(host);
    host.contains = async (branch, sha) => {
      await folder.write('issue-5', 'risk.md', 'BAND: low\n\n## Reasons\n\n- other\n');
      return contains(branch, sha);
    };
    const job = await orchestrator.run('issue-5', live());
    expect([job.stage, job.status]).toEqual(['pr', 'needs-human']);
    expect(await folder.read('issue-5', 'integrity-hold.txt')).toContain('jobs/issue-5/risk.md');
    expect(host.branches.size).toBe(0);
    // A new commit on the job's branch in the same moment stops it too.
    await rm(folder.path('issue-5', 'integrity-hold.txt'));
    await spine.decide('issue-5', { type: 'resume' });
    const tree = trees.place('issue-5');
    host.contains = async (branch, sha) => {
      await commitFiles(tree.path, { 'late.ts': 'x\n' });
      return contains(branch, sha);
    };
    const after = await orchestrator.run('issue-5', live());
    expect([after.stage, after.status]).toEqual(['pr', 'needs-human']);
    expect(host.branches.size).toBe(0);
  });

  it('stops before the step when something changed since the one before', async () => {
    const host = new MemoryCodeHost();
    const parts = await factory({ host });
    await spine.create(5);
    await parts.orchestrator.run('issue-5', live());
    await approve();
    const send = spine.send.bind(spine);
    spine.send = async (id, event) => {
      if (event.type === 'risk.assessed') await writeFile(folder.path(id, 'contested.md'), 'x\n');
      return send(id, event);
    };
    const job = await parts.orchestrator.run('issue-5', live());
    expect([job.stage, job.status]).toEqual(['pr', 'needs-human']);
    expect(host.calls).toHaveLength(0);
  });

  it('shows a contested security finding to the person who merges', async () => {
    const { host } = await throughApproval({
      answers: {
        'reviewer-security': [SAMPLE_CHANGES],
        refuter: [sampleAnswers('refuted', 'security')],
      },
      agents: { builderFiles: () => ({ 'package.json': '{}\n' }) },
    });
    const body = host.pulls[0]?.body ?? '';
    expect(body).toContain('Judge them yourself');
    expect(body).toContain('### security F1 (major): sample finding');
    expect(body).toContain('**high** (rules: medium)');
    expect(body).toContain('The final band is high because a security finding is contested.');
  });

  it('names the ticket of a job from Jira, and nowhere its site', async () => {
    const spec = SAMPLE_SPEC.replace('sample change', 'greet as acme.atlassian.net does');
    const { orchestrator, host } = await factory({ answers: { 'spec-writer': [spec] } });
    const id = 'jira-abc-12';
    await spine.create('ABC-12');
    await orchestrator.run(id, live());
    await approveSpec(spine, folder, id, await specToApprove(spine, folder, id));
    expect((await orchestrator.run(id, live())).stage).toBe('merge');
    const [pull] = host.pulls;
    expect(pull?.title).toBe('feat: greet as [jira] does');
    expect(pull?.body).toContain('Ticket: ABC-12');
    const head = host.branches.get(`factory/${id}`) ?? '';
    const message = await gitValue(repo, ['log', '-1', '--format=%B', head]);
    expect(message).toContain('Refs: ABC-12');
    expect(`${pull?.body ?? ''}${message}`).not.toContain('atlassian');
  });

  it('replaces its own branch and pull request after the person sends the work back', async () => {
    const { orchestrator, host } = await throughApproval({
      answers: {
        'spec-writer': [SAMPLE_SPEC, SAMPLE_SPEC.replace('feat: sample change', 'fix: other')],
      },
      agents: { builderFiles: (call) => ({ [`src/${String(call)}.ts`]: 'x\n' }) },
    });
    const first = await pulled();
    await requestSpecChanges(spine, folder, 'issue-5', 'Do the other thing.');
    await orchestrator.run('issue-5', live());
    await approve();
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    const second = await pulled();
    expect(second.number).toBe(first.number);
    expect(second.head).not.toBe(first.head);
    expect(host.pulls.map((pull) => pull.title)).toEqual(['fix: other']);
  });

  it('keeps the band of a job that was sent back from its pull request', async () => {
    const { orchestrator } = await throughApproval({
      answers: {
        'risk-assessor': ['BAND: high\n\n## Reasons\n\n- a\n', 'BAND: low\n\n## Reasons\n\n- b\n'],
      },
    });
    await requestSpecChanges(spine, folder, 'issue-5', 'Do the other thing.');
    await orchestrator.run('issue-5', live());
    await approve();
    const job = await orchestrator.run('issue-5', live());
    expect([job.stage, job.riskBand]).toEqual(['merge', 'high']);
  });

  it('asks for a spec once more when it could not be published as it is', async () => {
    const value = `ghp_${'a'.repeat(36)}`;
    const { agents, orchestrator } = await factory({
      answers: { 'spec-writer': [SAMPLE_SPEC.replace('The rest.', value), SAMPLE_SPEC] },
    });
    await spine.create(5);
    expect((await orchestrator.run('issue-5', live())).stage).toBe('spec-approval');
    expect(agents.inputs.get('spec-writer')).toHaveLength(2);
    expect(lines.join('\n')).toContain('spec.md holds a GitHub token');
  });

  it('lets a person send back work the host refuses', async () => {
    await cutOffAt('push');
    const job = await requestSpecChanges(spine, folder, 'issue-5', 'Leave that file out.');
    expect([job.stage, job.status]).toEqual(['spec', 'active']);
  });

  it('tells the builder about a sign-in value in its change, and never publishes it', async () => {
    const value = `ghp_${'a'.repeat(36)}`;
    const { job, host, orchestrator, agents } = await throughApproval({
      agents: {
        builderFiles: (call) => ({ 'src/a.ts': call === 1 ? `const t = '${value}';\n` : 'x\n' }),
      },
    });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
    expect(lines.join('\n')).toContain('the change holds a GitHub token');
    expect(lines.join('\n')).not.toContain(value);
    await spine.decide('issue-5', { type: 'resume' });
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(agents.inputs.get('builder')?.[1]).toContain('last-problem.md');
    // The first build's commit held the value; the published history does not.
    const { head } = await pulled();
    expect(await gitValue(repo, ['log', '-p', `${head}^..${head}`])).not.toContain(value);
    expect(host.pulls).toHaveLength(1);
  });
});
