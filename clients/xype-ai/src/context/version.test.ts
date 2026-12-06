// A change to the chunker, a grammar or the scrub rules that alters what clients cut or
// send must come with a new CHUNKER_VERSION, or old and new clients would rewrite the
// same index in turn. The fingerprint makes such a change fail here first.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseRules, SecretScrubber } from '@/security/scrubber';

import { chunkFile, loadParsers } from './chunker';
import { grammarFile, LANGUAGE_IDS } from './grammars';
import { buildTree } from './merkle';
import { SAMPLES } from './samples';
import { CHUNKER_FINGERPRINT } from './version';

const GRAMMAR_DIR = fileURLToPath(new URL('../../grammars', import.meta.url));
const RULES = new URL('../../../../packages/scrub-rules/rules.json', import.meta.url);
const missing = LANGUAGE_IDS.filter((id) => !existsSync(grammarFile(GRAMMAR_DIR, id)));
const skip = missing.length > 0 && process.env['XYPE_REQUIRE_GRAMMARS'] !== '1';
// Generous: the samples must never fall back to line windows on a loaded runner.
const BUDGET_MS = 60_000;

// Synthetic, split so secret scanners never see a whole token: the scrubber's own code
// (not only its rules) must show up in the fingerprint.
const SECRET = ['ghp_', 'Q4nW8zK2pL6vR1tY9cX3dF7h', 'J5sB0eMu2i'].join('');
const PLANTED = {
  path: 'app/settings.py',
  text: `TOKEN = "${SECRET}"

def token():
    return TOKEN
`,
};
// A fixed repository key: the root hash covers ids, line ranges and the tree's shape.
const REPO_KEY = new Uint8Array(32).fill(3);

/** Scrubs and cuts the samples, then builds their tree, as the sync does. */
async function fingerprint(): Promise<string> {
  const rules = readFileSync(RULES, 'utf8');
  const scrubber = new SecretScrubber(parseRules(JSON.parse(rules)));
  const { parsers } = await loadParsers(GRAMMAR_DIR);
  const files = [...LANGUAGE_IDS.map((id) => SAMPLES[id]), PLANTED].map(({ path, text }) => ({
    path,
    chunks: chunkFile(parsers, path, scrubber.scrub(text).text, BUDGET_MS),
  }));
  return createHash('sha256')
    .update(rules)
    .update(JSON.stringify(files))
    .update(buildTree(REPO_KEY, files).rootHash)
    .digest('hex');
}

describe.skipIf(skip)('CHUNKER_VERSION', () => {
  it('scrubs the planted secret, so the scrubber is part of the fingerprint', () => {
    const scrubber = new SecretScrubber(parseRules(JSON.parse(readFileSync(RULES, 'utf8'))));
    expect(scrubber.scrub(PLANTED.text).text).not.toContain(SECRET);
  });

  it('changes with what the chunker and the scrub rules produce', async () => {
    const actual = await fingerprint();
    expect(
      actual,
      `The cut or the scrub rules changed: bump CHUNKER_VERSION here and in ` +
        `server/common_lib/merkle.py, then set CHUNKER_FINGERPRINT to ${actual}.`,
    ).toBe(CHUNKER_FINGERPRINT);
  });
});
