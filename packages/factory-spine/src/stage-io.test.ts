import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findShell } from '#spine/cli-wiring.ts';
import { StageOutputError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { MAX_OUTPUT_BYTES, clearExchange, prepareExchange, readOutput } from '#spine/stage-io.ts';

let tree: string;
const out = (name: string): string => join(tree, '.xype-out', name);

beforeEach(async () => {
  tree = await mkdtemp(join(tmpdir(), 'xype-tree-'));
  await prepareExchange(tree, { 'spec.md': '# s\n', 'review/review-code.md': 'VERDICT: PASS\n' });
});

afterEach(async () => {
  await rm(tree, { recursive: true, force: true });
});

describe('stage exchange', () => {
  it('writes the inputs into an emptied .xype-in/ and leaves an empty .xype-out/', async () => {
    await writeFile(out('stale.md'), 'old');
    await prepareExchange(tree, { 'spec.md': '# s\n' });
    expect(await readdir(join(tree, '.xype-in'))).toEqual(['spec.md']);
    expect(await readdir(join(tree, '.xype-out'))).toEqual([]);
  });

  it('refuses input names that climb out', async () => {
    await expect(prepareExchange(tree, { '../x.md': 'x' })).rejects.toBeInstanceOf(UnsafePathError);
  });

  it('unlinks a linked exchange folder without touching its target', async () => {
    const target = join(tree, 'target');
    await mkdir(target);
    await writeFile(join(target, 'keep.md'), 'keep');
    await rm(join(tree, '.xype-out'), { recursive: true });
    await symlink(target, join(tree, '.xype-out'), 'junction');
    await clearExchange(tree);
    expect(await lstatIfAny(join(tree, '.xype-out'))).toBeUndefined();
    expect(await readdir(target)).toEqual(['keep.md']);
  });

  it('reads the first line word, with a BOM and CRLF', async () => {
    await writeFile(out('intake.md'), '﻿DECISION: needs-info\r\nmore\r\n');
    await expect(readOutput(tree, 'intake.md', 'decision')).resolves.toMatchObject({
      word: 'needs-info',
    });
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['wrong first line', 'Verdict: pass\n'],
    ['too large', `VERDICT: PASS\n${'x'.repeat(MAX_OUTPUT_BYTES)}`],
    ['not UTF-8', Buffer.from([0x56, 0xff, 0xfe])],
  ])('refuses an output that is %s', async (_what, content) => {
    if (content !== undefined) await writeFile(out('review-code.md'), content);
    await expect(readOutput(tree, 'review-code.md', 'verdict')).rejects.toBeInstanceOf(
      StageOutputError,
    );
  });

  it('refuses a linked output file or folder', async () => {
    const target = join(tree, 'elsewhere');
    await mkdir(target);
    await writeFile(join(target, 'risk.md'), 'BAND: low\n');
    await symlink(target, join(tree, '.xype-out', 'risk.md'), 'junction');
    await expect(readOutput(tree, 'risk.md', 'band')).rejects.toBeInstanceOf(StageOutputError);
    await rm(join(tree, '.xype-out'), { recursive: true });
    await symlink(target, join(tree, '.xype-out'), 'junction');
    await expect(readOutput(tree, 'risk.md', 'band')).rejects.toBeInstanceOf(StageOutputError);
  });
});

describe('findShell', () => {
  it('uses /bin/sh off Windows and never a relative PATH entry on Windows', () => {
    expect(findShell({}, 'linux')).toBe('/bin/sh');
    expect(findShell({ PATH: '.' }, 'win32')).toBeUndefined();
  });
});
