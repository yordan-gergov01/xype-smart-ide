#!/usr/bin/env node
import { resolve } from 'node:path';

import { overlayFiles } from 'factory-pack';

import { systemClock, type Clock } from '#spine/clock.ts';
import { FactoryError } from '#spine/errors.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { initProject } from '#spine/init.ts';
import { serializeJob } from '#spine/job-file.ts';
import type { Job } from '#spine/job.ts';
import { Spine } from '#spine/spine.ts';
import type { FactoryEvent } from '#spine/transitions.ts';

export interface CliIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /**
   * Both stdin and stdout are terminals. This catches a script or an agent's plain shell
   * running a human command by mistake; it is not a security boundary (a pseudo-terminal
   * fakes it). The pack's stage guard refuses these commands for agents.
   */
  readonly interactive: boolean;
  readonly cwd: string;
  readonly clock?: Clock;
}

export const USAGE = `Usage: xype-factory <command> [--root <dir>]

  init                         give the project its .factory/ overlay from the pack
  create <issue>               start a job for issue <issue>
  show <id>                    print a job
  list                         list jobs
  approve-spec <id>            approve the spec (human, interactive terminal only)
  request-spec-changes <id>    send the spec back (human)
  mark-merged <id>             record the merge (human)
  resume <id>                  resume a job that needs a human (human)
  cancel <id>                  stop a job (human)
`;

const HUMAN_COMMANDS: Readonly<Record<string, FactoryEvent>> = {
  'approve-spec': { type: 'spec.approved' },
  'request-spec-changes': { type: 'spec.changes-requested' },
  'mark-merged': { type: 'merge.done' },
  resume: { type: 'resume' },
  cancel: { type: 'cancel' },
};

const NO_ARGUMENT = new Set(['list', 'init']);

class UsageError extends Error {}

interface Parsed {
  readonly command: string;
  readonly arg: string | undefined;
  readonly root: string | undefined;
}

function parse(argv: readonly string[]): Parsed {
  const rest = [...argv];
  let root: string | undefined;
  const at = rest.indexOf('--root');
  if (at !== -1) {
    root = rest[at + 1];
    if (root === undefined || root.startsWith('--')) throw new UsageError('--root needs a folder');
    rest.splice(at, 2);
  }
  const flag = rest.find((word) => word.startsWith('-') && !/^-?[0-9]/.test(word));
  if (flag !== undefined) throw new UsageError(`unknown option ${JSON.stringify(flag)}`);
  if (root === '') throw new UsageError('--root needs a folder');
  const [command, arg, ...extra] = rest;
  if (command === undefined) throw new UsageError('missing command');
  const arity = NO_ARGUMENT.has(command) ? 0 : 1;
  if (extra.length > 0 || (arg !== undefined) !== (arity === 1)) {
    throw new UsageError(`wrong arguments for ${JSON.stringify(command)}`);
  }
  return { command, arg, root };
}

function required(arg: string | undefined, what: string): string {
  if (arg === undefined) throw new UsageError(`missing ${what}`);
  return arg;
}

function issueNumber(arg: string | undefined): number {
  const text = required(arg, '<issue>');
  if (!/^[1-9][0-9]{0,9}$/.test(text)) throw new UsageError('<issue> must be a positive number');
  return Number(text);
}

function line(job: Job): string {
  return `${job.id}\t${job.stage}\t${job.status}`;
}

async function run(spine: Spine, parsed: Parsed, io: CliIo, root: string): Promise<void> {
  const { command, arg } = parsed;
  if (command === 'init') {
    (await initProject(root, overlayFiles())).forEach((path) => {
      io.out(path);
    });
    return;
  }
  const event = Object.hasOwn(HUMAN_COMMANDS, command) ? HUMAN_COMMANDS[command] : undefined;
  if (event !== undefined) {
    if (!io.interactive) {
      throw new FactoryError(`${command} needs a person at an interactive terminal`);
    }
    io.out(line(await spine.decide(required(arg, '<id>'), event)));
    return;
  }
  if (command === 'create') io.out(line(await spine.create(issueNumber(arg))));
  else if (command === 'show') io.out(serializeJob(await spine.get(required(arg, '<id>'))));
  else if (command === 'list')
    (await spine.list()).forEach((job) => {
      io.out(line(job));
    });
  else throw new UsageError(`unknown command ${JSON.stringify(command)}`);
}

/** Runs one CLI command; returns the exit code (0 ok, 1 refused or invalid, 2 usage). */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    const root = resolve(io.cwd, parsed.root ?? '.');
    await run(new Spine(new FsJobStore(root), io.clock ?? systemClock), parsed, io, root);
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`${error.message}\n\n${USAGE}`);
      return 2;
    }
    if (error instanceof FactoryError) {
      io.err(error.message);
      return 1;
    }
    throw error;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), {
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
    interactive: process.stdin.isTTY && process.stdout.isTTY,
    cwd: process.cwd(),
  });
}
