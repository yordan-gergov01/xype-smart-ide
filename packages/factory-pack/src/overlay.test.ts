import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { PACK_VERSION, defaultConfig, overlayFiles } from '#pack/index.ts';

describe('overlay', () => {
  it("records the pack's own version", () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { version: string };
    expect(PACK_VERSION).toBe(manifest.version);
    expect(defaultConfig().pack).toBe(PACK_VERSION);
  });

  it('has every template, with Unix line endings, and only the scripts executable', () => {
    const files = overlayFiles();
    expect(files.map((f) => f.name)).toEqual([
      'config.json',
      'checks.sh',
      'install.sh',
      'box.Dockerfile',
      'box.json',
      'deep-checks.sh',
      'risk.json',
      'README.md',
    ]);
    for (const file of files) {
      expect(file.content.length).toBeGreaterThan(0);
      expect(file.content).not.toMatch(/\r/);
      expect(file.executable).toBe(file.name.endsWith('.sh'));
    }
    expect(files.find((f) => f.name === 'checks.sh')?.content).toMatch(/^#!\/usr\/bin\/env sh\n/);
  });
});
