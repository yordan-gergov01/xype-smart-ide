import type { BrowserStep } from '#spine/browser-checks.ts';
import { fingerprintOf, type Finding } from '#spine/explore-docs.ts';
import { leaksInJson } from '#spine/leaks.ts';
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
  /** The deployment's address, when the project has one. */
  readonly address: string | undefined;
  readonly folders: readonly PrivateFolder[];
}

/** A text of the agent without the person's folders and the deployment's address. */
export function hidden(text: string, { address, folders }: Hidden): string {
  const shown = hideFolders(text, folders);
  return address === undefined ? shown : hideAddress(shown, address);
}

/** The draft, or the kinds of sign-in values that keep it from being published. */
export type Publishable = ProposalDraft | { readonly leaks: readonly string[] };

/** `source` is what the agent wrote, before anything in it was replaced. */
export function publishable(source: unknown, draft: ProposalDraft): Publishable {
  const leaks = leaksInJson(`${JSON.stringify(source)}\n${draft.title}\n${draft.body}`);
  return leaks.length > 0 ? { leaks } : draft;
}

/**
 * The issue for a reproduced finding, or the kinds of sign-in values that keep it from being
 * published. The agent's text stands in code blocks, so the host acts on none of it.
 */
export function proposalOf(finding: Finding, hide: Hidden): Publishable {
  const block = (text: string): string => quoted(hidden(text, hide), MAX_BLOCK, 'steps');
  const steps = finding.steps.map((step, i) => `${String(i + 1)}. ${line(step)}`).join('\n');
  const title = `Explorer: ${hidden(finding.title, hide)}`;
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
    markOf('explorer', fingerprintOf(finding)),
  ].join('\n\n');
  return publishable(finding, { title, body });
}
