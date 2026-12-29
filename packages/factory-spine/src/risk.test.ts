import { readFileSync } from 'node:fs';

import { defaultRiskRules, overlayFiles } from 'factory-pack';
import { describe, expect, it } from 'vitest';
import { DOCUMENTS } from 'xype-config';

import { RiskRulesInvalidError } from '#spine/errors.ts';
import type { RiskBand } from '#spine/job.ts';
import { bandRank, higherBand, parseRiskRules, ruleBand } from '#spine/risk.ts';

const PACK = defaultRiskRules();
const band = (...paths: string[]): string => ruleBand(paths, PACK).band;

describe('pack risk rules', () => {
  it.each([
    ['server/backend/api/auth/routes.py'],
    ['src/login-form.tsx'],
    ['src/TokenStore.ts'],
    ['server/migrations/versions/0002_x.py'],
    ['db/schema.sql'],
    ['.github/workflows/ci.yml'],
    ['deploy/docker-compose.yml'],
    ['infra/main.tf'],
    ['Dockerfile'],
    ['.claude/settings.json'],
    ['CLAUDE.md'],
    ['docs/CONTRIBUTING.md'],
    ['docs/prompts/spec.md'],
    ['.factory/checks.sh'],
    ['.env.example'],
    ['.devcontainer/Dockerfile'],
    ['.config/auth.ts'],
    ['pkg/.env.local'],
    ['a/.secrets.json'],
    ['a/.hidden/migrations/x.py'],
    ['packages/x/.claude/agents/a.md'],
    ['sub/.factory/checks.sh'],
    ['docker/app.dockerfile'],
    ['.vscode/tasks.json'],
    ['.npmrc'],
    ['.husky/pre-commit'],
    ['certs/server.pem'],
    ['server/backend/services/tokens/store.py'],
    ['src/secrets/x.ts'],
    ['server/common_lib/crypto/k.py'],
    ['src/sessions/x.ts'],
    ['server/backend/dal/permissions/q.py'],
    ['db/schemas/v1.json'],
    ['keys/server.crt'],
    ['keys/client.p12'],
    ['home/id_rsa.pub'],
  ])('puts %s in high', (path) => {
    expect(band(path)).toBe('high');
  });

  it.each([
    ['package.json'],
    ['clients/x/package-lock.json'],
    ['server/requirements/dev.txt'],
    ['apps/.web/package.json'],
    ['yarn.lock'],
    ['Makefile'],
    ['manage.py'],
    ['gradlew.bat'],
    ['src/App.csproj'],
    ['web/vitest.config.ts'],
  ])('puts the dependency file %s in medium', (path) => {
    expect(band(path)).toBe('medium');
  });

  it('leaves ordinary code low, and takes the highest band of all paths', () => {
    expect(band('src/app.ts', 'README.md', '.prettierrc', 'docs/x.md')).toBe('low');
    expect(band()).toBe('low');
    expect(band('src/app.ts', 'package.json', 'deploy/x.yml')).toBe('high');
  });

  it('ignores case and Windows separators', () => {
    expect(band('.GITHUB\\Workflows\\CI.yml')).toBe('high');
  });

  it('names the rules that set the band, sorted, never the paths', () => {
    const result = ruleBand(['src/auth.ts', '.github/x.yml', 'package.json'], [...PACK].reverse());
    expect(result).toEqual({ band: 'high', reasons: ['auth-and-secrets', 'infra-and-ci'] });
  });

  it('lets overlay rules add, never lower', () => {
    const overlay = parseRiskRules(
      JSON.stringify({
        rules: [
          { name: 'billing', band: 'high', paths: ['src/billing/**'] },
          { name: 'try-to-lower', band: 'low', paths: ['.github/**'] },
        ],
      }),
    );
    expect(ruleBand(['src/billing/x.ts'], [...PACK, ...overlay]).band).toBe('high');
    expect(ruleBand(['.github/x.yml'], [...PACK, ...overlay]).band).toBe('high');
  });

  it('orders bands', () => {
    expect(higherBand(null, 'low')).toBe('low');
    expect(higherBand('high', 'low')).toBe('high');
    expect(higherBand('low', 'medium')).toBe('medium');
    expect([null, 'low', 'medium', 'high'].map((b) => bandRank(b as RiskBand | null))).toEqual([
      -1, 0, 1, 2,
    ]);
  });
});

describe('glob matching', () => {
  it('stays fast on globs and paths built to make a matcher backtrack', () => {
    const rules = parseRiskRules(
      JSON.stringify({
        rules: [
          { name: 'stars', band: 'high', paths: ['**/**/**/**/x', '*a*a*a*a*a*b'] },
          { name: 'normal', band: 'high', paths: ['**/src/**/test/**/*.ts'] },
        ],
      }),
    );
    const paths = ['a/'.repeat(300) + 'y', 'a'.repeat(5000), 'src/' + 'q/'.repeat(1000) + 'z.js'];
    const started = performance.now();
    expect(ruleBand(paths, rules).band).toBe('low');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('matches the documented forms', () => {
    const rules = parseRiskRules(
      JSON.stringify({
        rules: [{ name: 'r', band: 'high', paths: ['.github/**', '**/x/*.ts', 'a?c', 'q/**/z'] }],
      }),
    );
    for (const path of ['.github/w/ci.yml', 'deep/x/y.ts', 'x/y.ts', 'abc', 'q/z', 'q/1/2/z']) {
      expect(ruleBand([path], rules).band).toBe('high');
    }
    for (const path of ['github/w.yml', 'x/y/z.ts', 'abbc', 'q', 'qz']) {
      expect(ruleBand([path], rules).band).toBe('low');
    }
  });
});

describe('overlay risk rules', () => {
  it("accepts the pack's empty template and this repository's rules", () => {
    const template = overlayFiles().find((f) => f.name === 'risk.json')?.content ?? '';
    expect(parseRiskRules(template)).toEqual([]);
    const mine = readFileSync(new URL('../../../.factory/risk.json', import.meta.url), 'utf8');
    const rules = parseRiskRules(mine);
    for (const path of [
      'packages/x/vitest.pure.config.ts',
      'web/vitest.config.ts',
      'stryker.config.json',
    ]) {
      expect(ruleBand([path], rules).band).toBe('high');
    }
  });

  const rule = { name: 'x', band: 'high', paths: ['a/**'] };
  it('takes a file at every limit', () => {
    const paths = Array.from({ length: 100 }, () => 'a'.repeat(200));
    const name = 'n'.repeat(40);
    const text = JSON.stringify({ rules: [{ ...rule, name, paths }] });
    expect(parseRiskRules(text.padEnd(DOCUMENTS.maxRiskBytes))).toEqual([{ ...rule, name, paths }]);
    const many = JSON.stringify({ rules: Array.from({ length: 200 }, () => rule) });
    expect(parseRiskRules(many)).toHaveLength(200);
  });

  it.each([
    ['not JSON', 'secret-ish {'],
    ['no rules list', '{}'],
    ['an unknown top-level field', JSON.stringify({ rules: [], notes: 'x' })],
    ['an unknown rule field', JSON.stringify({ rules: [{ ...rule, why: 'x' }] })],
    ['a name with more after it', JSON.stringify({ rules: [{ ...rule, name: 'a b' }] })],
    ['a name that is no text', JSON.stringify({ rules: [{ ...rule, name: 7 }] })],
    ['a band that is no text', JSON.stringify({ rules: [{ ...rule, band: 7 }] })],
    ['an empty glob', JSON.stringify({ rules: [{ ...rule, paths: [''] }] })],
    ['a glob that is no text', JSON.stringify({ rules: [{ ...rule, paths: [7] }] })],
    ['a long glob', JSON.stringify({ rules: [{ ...rule, paths: ['a'.repeat(201)] }] })],
    [
      'too many globs',
      JSON.stringify({ rules: [{ ...rule, paths: Array.from({ length: 101 }, () => 'a') }] }),
    ],
    ['a file that is too large', `{ "rules": [] }${' '.repeat(DOCUMENTS.maxRiskBytes)}`],
    ['a bad name', JSON.stringify({ rules: [{ ...rule, name: 'Has Spaces' }] })],
    ['a bad band', JSON.stringify({ rules: [{ ...rule, band: 'extreme' }] })],
    ['no globs', JSON.stringify({ rules: [{ ...rule, paths: [] }] })],
    ['a backslash glob', JSON.stringify({ rules: [{ ...rule, paths: ['a\\b'] }] })],
    ['too many rules', JSON.stringify({ rules: Array.from({ length: 201 }, () => rule) })],
  ])('refuses %s without quoting it', (_what, text) => {
    expect(() => parseRiskRules(text)).toThrow(RiskRulesInvalidError);
    expect(() => parseRiskRules(text)).not.toThrow(/secret-ish/);
  });
});
