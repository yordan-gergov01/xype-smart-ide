import { createHash } from 'node:crypto';

import { BOX_TOOL, FILE_TOOLS } from 'factory-pack';

import { isRecord, type Fields } from '#spine/fields.ts';

/** One call of a tool, as far as it may be told: never contents, patterns or words. */
export interface ToolUse {
  readonly tool: string;
  /** The file or folder, as the agent wrote it. */
  readonly path?: string;
  /** The project's command, by the name the agent gave. */
  readonly command?: string;
  /** The digest of the whole call, to see the same one again; it is never written anywhere. */
  readonly call: string;
}

const textIn = (input: Fields, ...names: string[]): string | undefined =>
  names.map((name) => input[name]).find((value) => typeof value === 'string');

function useOf(part: unknown): ToolUse | undefined {
  if (!isRecord(part) || part.type !== 'tool_use' || !isRecord(part.input)) return undefined;
  const { name, input } = part;
  const call = createHash('sha256')
    .update(JSON.stringify([name, input]))
    .digest('hex');
  if (name === BOX_TOOL) {
    const command = textIn(input, 'name');
    return { tool: BOX_TOOL, call, ...(command !== undefined && { command }) };
  }
  if (typeof name !== 'string' || !(FILE_TOOLS as readonly string[]).includes(name))
    return undefined;
  const path = textIn(input, 'file_path', 'path');
  return { tool: name, call, ...(path !== undefined && { path }) };
}

/** The tools an `assistant` message of a session calls. */
export function toolUses(message: Fields): readonly ToolUse[] {
  const { type, message: body } = message;
  if (type !== 'assistant' || !isRecord(body) || !Array.isArray(body.content)) return [];
  return body.content.map(useOf).filter((use) => use !== undefined);
}
