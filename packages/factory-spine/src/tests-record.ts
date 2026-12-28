import { StageOutputError } from '#spine/errors.ts';
import { isRecord, onlyKeys } from '#spine/fields.ts';
import type { StageContext } from '#spine/step-context.ts';
import type { FileRange } from '#spine/work-commit.ts';

const FILE = 'tests-record.json';
const SHA = /^[0-9a-f]{40}$/;

/** Where the independent tests are; one file, so a run cut off never leaves half of it. */
export interface TestsRecord {
  /** The commit with the test writer's files alone on the base; the base when there are none. */
  readonly tests: string;
  /** The builder's work, put aside while the test writer works on `tests`. */
  readonly work?: string;
  /** The commit the next build starts from. */
  readonly start?: string;
}

export async function readRecord(ctx: StageContext): Promise<TestsRecord> {
  const text = (await ctx.read(FILE)) ?? '';
  // A job whose build began before there was a test writer has no tests to protect.
  if (text === '') return { tests: ctx.base.sha };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (
    !isRecord(value) ||
    !onlyKeys(value, ['tests', 'work', 'start']) ||
    !Object.values(value).every((sha) => typeof sha === 'string' && SHA.test(sha)) ||
    value.tests === undefined
  ) {
    throw new StageOutputError(`${FILE} is broken`);
  }
  return value as unknown as TestsRecord;
}

export async function writeRecord(ctx: StageContext, record: TestsRecord): Promise<void> {
  await ctx.write(FILE, `${JSON.stringify(record)}\n`);
}

/** The test writer's files, as every commit of the builder's work must hold them. */
export async function protectedTests(ctx: StageContext): Promise<readonly FileRange[]> {
  return [{ from: ctx.base.sha, to: (await readRecord(ctx)).tests }];
}

/** The paths of those files. */
export async function protectedPaths(ctx: StageContext): Promise<readonly string[]> {
  return ctx.changedPaths(ctx.base.sha, (await readRecord(ctx)).tests);
}
