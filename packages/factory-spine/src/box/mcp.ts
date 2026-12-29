import { createInterface } from 'node:readline';

import type { Answer } from '#spine/box/session.ts';
import { isRecord, type Fields } from '#spine/fields.ts';

/** The one tool the server has. */
export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Fields;
  call(input: Fields): Promise<Answer>;
}

const NO_METHOD = -32601;
const BAD_INPUT = -32602;
const FAILED = -32603;

interface Refusal {
  readonly code: number;
  readonly message: string;
}

const isRefusal = (value: Fields | Refusal): value is Refusal => 'code' in value;

async function resultOf(method: string, params: Fields, tool: Tool): Promise<Fields | Refusal> {
  const { name, description, inputSchema } = tool;
  switch (method) {
    case 'initialize': {
      const { protocolVersion } = params;
      const version = typeof protocolVersion === 'string' ? protocolVersion : '2025-06-18';
      const serverInfo = { name: 'xype-box', version: '1' };
      return { protocolVersion: version, capabilities: { tools: {} }, serverInfo };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: [{ name, description, inputSchema }] };
    case 'tools/call': {
      const input = params.arguments ?? {};
      if (params.name !== name || !isRecord(input)) {
        return { code: BAD_INPUT, message: 'unknown tool or input' };
      }
      const { text, isError } = await tool.call(input);
      return { content: [{ type: 'text', text }], isError };
    }
    default:
      return { code: NO_METHOD, message: 'unknown method' };
  }
}

/**
 * Serves one tool over the Model Context Protocol on standard input and output: one JSON
 * message a line. By hand, since a server of one tool needs four methods of it. Resolves when
 * the input ends.
 */
export async function serve(
  tool: Tool,
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Promise<void> {
  const say = (message: Fields): void => {
    output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };
  const answer = async (line: string): Promise<void> => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(message) || typeof message.method !== 'string') return;
    const { id, method, params } = message;
    // A notification wants no answer.
    if (id === undefined || id === null) return;
    try {
      const result = await resultOf(method, isRecord(params) ? params : {}, tool);
      say(isRefusal(result) ? { id, error: result } : { id, result });
    } catch {
      say({ id, error: { code: FAILED, message: 'the box server failed' } });
    }
  };
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => void answer(line));
  await new Promise<void>((done) => {
    lines.once('close', done);
  });
}
