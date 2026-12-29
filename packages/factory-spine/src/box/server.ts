// The box server: Claude Code starts it next to an agent that may run commands, as an MCP
// server on standard input and output. Its one tool runs a listed command in the job's box
// (ADR-0058). It is the spine's own program and runs on the person's machine; what an agent
// asks for runs only in the box. Usage: node server.ts <order as JSON in base64>.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { Container } from '#spine/box/container.ts';
import { Docker, type DockerAt } from '#spine/box/docker.ts';
import { serve, type Tool } from '#spine/box/mcp.ts';
import { BoxSession } from '#spine/box/session.ts';
import type { BoxCommand } from '#spine/box/settings.ts';
import { WorktreeSync } from '#spine/box/worktree-sync.ts';

/** What the spine tells the server; it comes from nowhere else. */
export interface ServerOrder {
  readonly docker: DockerAt;
  readonly box: { readonly name: string; readonly label: string };
  readonly worktree: string;
  readonly commands: readonly (readonly [string, BoxCommand])[];
  readonly hosts: readonly string[];
  readonly installFile: string;
  readonly installed: boolean;
  /** The stage guard's policy module, by absolute path. */
  readonly policy: string;
}

interface Policy {
  writeRefusal(file: string, place: object): string | undefined;
  placeFrom(argv: readonly string[]): object;
}

function toolOf(session: BoxSession): Tool {
  return {
    name: 'run',
    description:
      'Runs one of the project\u2019s commands in a closed box that holds a copy of the project ' +
      'and has no internet. Your edits are in it, and files a command changes come back. ' +
      `There is no other way to run anything.\n${session.describe()}`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: { type: 'string', enum: session.names },
        words: {
          type: 'array',
          items: { type: 'string' },
          description: 'Arguments, one word each, such as the files to test. No shell reads them.',
        },
      },
    },
    call: ({ name, words = [] }) => {
      const list = Array.isArray(words) ? (words as unknown[]) : [undefined];
      if (typeof name !== 'string' || !list.every((word) => typeof word === 'string')) {
        return Promise.resolve({ text: 'Not run: name a command and its words.', isError: true });
      }
      return session.run(name, list, new AbortController().signal);
    },
  };
}

async function main(text: string): Promise<void> {
  const order = JSON.parse(Buffer.from(text, 'base64').toString('utf8')) as ServerOrder;
  const { worktree, commands, hosts, installFile, installed } = order;
  const policy = (await import(pathToFileURL(order.policy).href)) as Policy;
  const place = policy.placeFrom(['--worktree', worktree]);
  const box = new Container(new Docker(order.docker), order.box.name, order.box.label);
  const temp = await mkdtemp(join(tmpdir(), 'xype-box-'));
  try {
    const refusal = (path: string): string | undefined => policy.writeRefusal(path, place);
    const sync = new WorktreeSync(box, worktree, join(temp, 'index'), refusal);
    let begun: Promise<void> | undefined;
    // Begun with the first command, so Claude Code never waits for it at the start.
    const push = async (): Promise<void> => {
      await (begun ??= sync.start());
      await sync.push();
    };
    const session = new BoxSession({
      box,
      sync: { push, pull: () => sync.pull() },
      commands: new Map(commands),
      hosts,
      installFile,
      installed,
    });
    await serve(toolOf(session), process.stdin, process.stdout);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

await main(process.argv[2] ?? '');
