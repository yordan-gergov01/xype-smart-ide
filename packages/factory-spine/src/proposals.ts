import type { BrowserStep } from '#spine/browser-checks.ts';
import { fingerprintOf, type Finding } from '#spine/explore-docs.ts';
import { leaksIn, unescaped } from '#spine/leaks.ts';
import { markOf, type ProposalDraft } from '#spine/proposal-host.ts';
import { escaped, hideFolders, quoted, type PrivateFolder } from '#spine/public-text.ts';

/** More than the longest list of steps, and three blocks still fit in an issue. */
const MAX_BLOCK = 24_000;

/** The text without the deployment's address, which the public has no use for. */
export function hideAddress(text: string, address: string): string {
  const { origin, host, hostname } = new URL(address);
  return [origin, host, hostname].reduce(
    (out, name) =>
      out.replace(
        new RegExp(`(?:(?<![\\w-])|(?<=%[0-9a-f]{2}))${escaped(name)}(?![\\w-])`, 'gi'),
        '<address>',
      ),
    text,
  );
}

const line = (step: BrowserStep): string => JSON.stringify(step);

export interface Hidden {
  readonly address: string;
  readonly folders: readonly PrivateFolder[];
}

/**
 * The issue for a reproduced finding, or the kinds of sign-in values that keep it from being
 * published. The agent's text stands in code blocks, so the host acts on none of it.
 */
export function proposalOf(
  finding: Finding,
  { address, folders }: Hidden,
): ProposalDraft | { readonly leaks: readonly string[] } {
  const hide = (text: string): string => hideAddress(hideFolders(text, folders), address);
  const block = (text: string): string => quoted(hide(text), MAX_BLOCK, 'steps');
  const steps = finding.steps.map((step, i) => `${String(i + 1)}. ${line(step)}`).join('\n');
  const title = `Explorer: ${hide(finding.title)}`;
  const body = [
    'The XYPE explorer found this in a test deployment. A tool saw what stands under "Shown" in ' +
      'two new browsers and did not find what stands under "Expected" in a third. That this ' +
      'is wrong is the judgement of an agent.',
    'A person decides. The label `factory` hands this text to the factory, so read it first: ' +
      'an agent wrote it from pages it read. Close the issue if it is no problem; the ' +
      'explorer does not report it again.',
    `**Problem**\n\n${block(finding.summary)}`,
    `**Steps**\n\n${block(steps)}`,
    `**Shown**\n\n${block(line(finding.actual))}`,
    `**Expected**\n\n${block(line(finding.expected))}`,
    markOf(fingerprintOf(finding)),
  ].join('\n\n');
  const all = `${JSON.stringify(finding)}\n${title}\n${body}`;
  const leaks = [...new Set([...leaksIn(all), ...leaksIn(unescaped(all))])];
  return leaks.length > 0 ? { leaks } : { title, body };
}
