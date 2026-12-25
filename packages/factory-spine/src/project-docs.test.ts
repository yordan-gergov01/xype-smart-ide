import { describe, expect, it } from 'vitest';

import { docsList, projectDocs } from '#spine/project-docs.ts';

/** The groups of the list, each with its files. */
const groups = (paths: readonly string[]): string[][] =>
  docsList(paths)
    .split('\n## ')
    .slice(1)
    .map((part) => [...part.matchAll(/^- `(.+)`$/gm)].map(([, path]) => path ?? ''));

describe('the project’s documentation', () => {
  it('puts what the project is and its rules first, then its agents, docs and the rest', () => {
    const paths = [
      'src/api/README.md',
      'docs/adr/0001-x.md',
      'docs/architecture.rst',
      'ROADMAP.md',
      '.claude/agents/reviewer.md',
      '.claude/skills/release/SKILL.md',
      '.claude/rules/testing.md',
      '.cursor/rules/style.mdc',
      '.cursorrules',
      '.github/copilot-instructions.md',
      'AGENTS.md',
      'CLAUDE.md',
      'CONTRIBUTING.md',
      'README.md',
      'docs/README.md',
    ];
    const [first, agents, docs, near] = groups(paths);
    expect(first).toEqual([
      '.cursorrules',
      'AGENTS.md',
      'CLAUDE.md',
      'CONTRIBUTING.md',
      'README.md',
      '.github/copilot-instructions.md',
      'docs/README.md',
      '.claude/rules/testing.md',
      '.cursor/rules/style.mdc',
    ]);
    expect(agents).toEqual(['.claude/agents/reviewer.md', '.claude/skills/release/SKILL.md']);
    expect(docs).toEqual(['ROADMAP.md', 'docs/architecture.rst', 'docs/adr/0001-x.md']);
    expect(near).toEqual(['src/api/README.md']);
  });

  it('knows a README without an ending, in any case', () => {
    expect(projectDocs(['README', 'readme.txt', 'ReadMe.MD'])).toHaveLength(3);
  });

  it('leaves out other people’s code, licences, the factory’s own folder and odd names', () => {
    const paths = [
      'node_modules/x/README.md',
      'vendor/y/docs/a.md',
      'vendor/docs/a.md',
      'dist/docs/api.md',
      'tests/fixtures/docs/a.md',
      'tests/fixtures/README.md',
      '.factory/README.md',
      'LICENSE.md',
      'CHANGELOG.md',
      'docs/a`b.md',
      'docs/a\nb.md',
      'src/main.ts',
      'notes.txt',
    ];
    expect(projectDocs(paths)).toEqual([]);
    expect(docsList(paths)).toContain('None. Learn the project from its manifests');
  });

  it('keeps the project’s own files whose names look like output or licences', () => {
    const paths = [
      '.claude/skills/build/SKILL.md',
      '.claude/commands/build/web.md',
      '.claude/commands/changelog.md',
      '.codex/agents/helper.toml',
      'docs/build/setup.md',
      'docs/vendor/onboarding.md',
      'docs/history-service.md',
      'docs/notes.txt',
      'packages/api/docs/dist/ship.md',
    ];
    expect([...projectDocs(paths)].sort()).toEqual([...paths].sort());
  });

  it('puts the rules of one part of the project in a group of their own', () => {
    const [first, part, docs] = groups([
      'packages/api/CLAUDE.md',
      'docs/AGENTS.md',
      '.clinerules/a.md',
      '.windsurf/rules/b.md',
      '.junie/guidelines.md',
      'README.ja.md',
      'README.md',
    ]);
    expect(first).toEqual([
      'README.md',
      '.clinerules/a.md',
      '.junie/guidelines.md',
      '.windsurf/rules/b.md',
    ]);
    expect(part).toEqual(['docs/AGENTS.md', 'packages/api/CLAUDE.md']);
    expect(docs).toEqual(['README.ja.md']);
  });

  it('keeps the group that is read whole small', () => {
    const rules = Array.from({ length: 30 }, (_, i) => `.claude/rules/${String(i)}.md`);
    const [first, more] = groups(['README.md', ...rules]);
    expect(first).toHaveLength(15);
    expect(first?.[0]).toBe('README.md');
    expect(more).toHaveLength(16);
  });

  it('marks what the job itself changed', () => {
    const list = docsList(['AGENTS.md', 'README.md'], ['AGENTS.md']);
    expect(list).toContain('- `AGENTS.md` (changed or deleted by this job');
    expect(list).toContain('- `README.md`\n');
  });

  it('says how many it does not list in a very large project', () => {
    const paths = Array.from({ length: 500 }, (_, i) => `docs/${String(i)}.md`);
    expect(groups(paths)[0]).toHaveLength(200);
    expect(docsList(paths)).toContain('- and 300 more: list or search their folders');
  });
});
