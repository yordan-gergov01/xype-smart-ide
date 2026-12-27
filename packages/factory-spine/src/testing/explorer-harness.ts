import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { recordingPath, type Recording } from '#spine/testing/runner-contract.ts';

/** The planted problem of the sample site's `/orders`, as an agent reports it. */
export const ORDERS_FINDING = {
  title: 'the orders page shows an internal error',
  summary: 'The orders page should list the orders; it shows an internal error.',
  steps: [{ do: 'open', path: '/orders' }],
  actual: { do: 'see', target: { text: 'Internal error 500' } },
  expected: { do: 'see', target: { role: 'list' } },
};
export const VISIT_ORDERS = { title: 'the orders', steps: ORDERS_FINDING.steps };

/** One answer of the explorer. */
export const answer = (visits: readonly unknown[], findings: readonly unknown[] = []): string =>
  JSON.stringify({ visits, findings });
export const DONE = answer([]);

/**
 * An explorer that gives these answers, one per round, and then is done. `read` holds what it
 * found in `.xype-in/` in each round, all files together.
 */
export function fakeExplorer(answers: readonly string[], recording: Recording = 'success') {
  const read: string[] = [];
  const runner = new FakeRunner(recordingPath(recording), async ({ cwd }) => {
    const folder = join(cwd, '.xype-in');
    const entries = await readdir(folder, { recursive: true, withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile());
    const texts = files.map(async ({ name, parentPath }) => {
      return `## ${name}\n${await readFile(join(parentPath, name), 'utf8')}`;
    });
    read.push((await Promise.all(texts)).join('\n'));
    await mkdir(join(cwd, '.xype-out'), { recursive: true });
    const text = answers[read.length - 1] ?? DONE;
    await writeFile(join(cwd, '.xype-out', 'explore.json'), text);
  });
  return { runner, read };
}
