import { parsePull, PULL_FILE, SHA, type OpenedPull } from '#spine/code-host.ts';
import {
  BrowserCheckError,
  CodeHostError,
  ConfigInvalidError,
  FactoryError,
} from '#spine/errors.ts';
import { parseFactoryConfig, previewAddress, type FactoryConfig } from '#spine/factory-config.ts';
import { onlyKeys } from '#spine/fields.ts';
import { expectAddress, goalAt, proveCriteria } from '#spine/prove-criteria.ts';
import { jsonLines } from '#spine/run-lines.ts';
import { need, type StageContext } from '#spine/step-context.ts';

/** What the checks before the merge showed, for the person. */
export const PREVIEW_REPORT = 'preview.md';
/** The commit they were made on, which checks they were, and how many criteria passed. */
const PREVIEW_RECORD = 'preview.json';

export interface PreviewRecord {
  readonly head: string;
  readonly passed: number;
  readonly total: number;
  /** The digest of the checks. */
  readonly checks: string;
}

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** Undefined for anything that is not a record: it then counts as not checked. */
function parseRecord(text: string | undefined): PreviewRecord | undefined {
  const [value] = jsonLines(text ?? '');
  if (value === undefined || !onlyKeys(value, ['head', 'passed', 'total', 'checks']))
    return undefined;
  const { head, passed, total, checks } = value;
  if (typeof head !== 'string' || !SHA.test(head) || typeof checks !== 'string') return undefined;
  const counts = isCount(passed) && isCount(total) && passed <= total;
  return counts ? { head, passed, total, checks } : undefined;
}

const counted = ({ passed, total }: PreviewRecord): string =>
  `${String(passed)} of ${String(total)} criteria passed`;

/** What the person has to know before the merge, in the spine's own words. */
export function previewText(record: PreviewRecord | undefined, head: string): string {
  if (record === undefined) return 'Browser checks before the merge: not run.';
  if (record.head !== head) {
    return `Browser checks before the merge: only for the earlier commit ${record.head.slice(0, 12)}, not for this one.`;
  }
  const open = record.passed === record.total ? '' : '; the rest is NOT proven';
  return `Browser checks before the merge: ${counted(record)} on this commit${open}.`;
}

type Read = (name: string) => Promise<string | undefined>;

/** The same for a job; undefined when its project has no address for pull requests. */
export async function previewNote(read: Read, head: string): Promise<string | undefined> {
  let config: FactoryConfig;
  try {
    config = parseFactoryConfig((await read('base/config.json')) ?? '');
  } catch (error) {
    // `run` refuses such a job and says so; here it only has nothing to add.
    if (error instanceof ConfigInvalidError) return undefined;
    throw error;
  }
  if (config.verify?.preview === undefined) return undefined;
  return previewText(parseRecord(await read(PREVIEW_RECORD)), head);
}

/** The pull request still is what the evidence is about, and can still be merged. */
async function expectPull({ host, signal }: StageContext, opened: OpenedPull): Promise<void> {
  const now = await host.pull(opened.number, signal);
  const same = now.url === opened.url && now.into === opened.into && now.head === opened.head;
  if (!same || now.state !== 'open') {
    throw new FactoryError(
      `${opened.url} is no longer open at commit ${opened.head.slice(0, 12)} into ${opened.into}; nothing was recorded`,
    );
  }
}

/** The page of the deployment that names its commit names this one. */
async function expectVersion(
  ctx: StageContext,
  at: { readonly address: string; readonly version: string; readonly head: string },
): Promise<void> {
  const { address, version, head } = at;
  const steps = [
    { do: 'open', path: version },
    { do: 'shows-only', text: head },
  ] as const;
  const { outcome } = await ctx.browse(steps, { address, signedIn: false });
  if (outcome === 'passed') return;
  throw new BrowserCheckError(
    `${address}${version} does not show commit ${head}; nothing was recorded. Wait until the ` +
      'pull request is deployed, or see that the page shows its head and nothing else',
  );
}

/**
 * Checks the criteria where the pull request is deployed, before a person merges it. It moves
 * no job: the result is a report, a record bound to the commit, and a status on it.
 */
export async function checkPreview(ctx: StageContext): Promise<PreviewRecord> {
  const preview = ctx.base.config.verify?.preview;
  if (preview === undefined) throw new FactoryError('the project names no verify.preview');
  const opened = parsePull(await need(ctx, PULL_FILE));
  const { head } = opened;
  const address = previewAddress(preview, opened.number);
  const at = { address, version: preview.version, head };
  const goal = await goalAt(ctx, address);
  await expectPull(ctx, opened);
  await expectAddress(ctx, address);
  await expectVersion(ctx, at);
  const before = parseRecord(await ctx.read(PREVIEW_RECORD));
  // Only checks a person has seen fail are corrected: they asked for another run of these.
  const seen = before !== undefined && before.passed < before.total ? before.checks : undefined;
  const proof = await proveCriteria(ctx, goal, (checks) => checks === seen);
  await expectVersion(ctx, at);
  await expectPull(ctx, opened);
  await ctx.expectUntouched();
  const { passed, checks } = proof;
  const record = { head, passed: passed.length, total: goal.criteria.length, checks };
  const about = `Checked before the merge at ${address}, commit ${head}.\n\n`;
  await ctx.write(PREVIEW_REPORT, `${about}${proof.report}`);
  await ctx.write(PREVIEW_RECORD, `${JSON.stringify(record)}\n`);
  await publish(ctx, record);
  return record;
}

/** The result is the person's already; a host that fails must not lose it. */
async function publish(ctx: StageContext, record: PreviewRecord): Promise<void> {
  const { head, passed, total } = record;
  try {
    await ctx.host.reportPreview(head, passed === total, counted(record), ctx.signal);
  } catch (error) {
    if (!(error instanceof CodeHostError)) throw error;
    ctx.report(`recorded here, but not shown on the pull request: ${error.message}`);
  }
}
