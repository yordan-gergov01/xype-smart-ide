// Server-sent events read from a `fetch` body: `EventSource` cannot send the access token
// in a header, and a token never goes in a URL (ADR-0047).

export interface StreamMessage {
  readonly event: string;
  readonly data: string;
}

/**
 * The messages of one stream. It ends with the stream, or after `silenceMs` without a
 * byte: the hub writes every 15 seconds, so silence means a dead connection.
 */
export async function* streamMessages(
  body: ReadableStream<Uint8Array>,
  silenceMs: number,
): AsyncGenerator<StreamMessage> {
  let event = '';
  let data: string[] = [];
  for await (const line of lines(chunks(body, silenceMs))) {
    if (line === '') {
      if (data.length > 0) yield { event: event || 'message', data: data.join('\n') };
      event = '';
      data = [];
    } else if (line.startsWith('event:')) {
      event = fieldValue(line);
    } else if (line.startsWith('data:')) {
      data.push(fieldValue(line));
    }
  }
}

function fieldValue(line: string): string {
  return line.slice(line.indexOf(':') + 1).replace(/^ /, '');
}

async function* lines(parts: AsyncIterable<string>): AsyncGenerator<string> {
  let rest = '';
  for await (const part of parts) {
    const complete = (rest + part).split('\n');
    rest = complete.pop() ?? '';
    for (const line of complete) yield line.replace(/\r$/, '');
  }
}

async function* chunks(
  body: ReadableStream<Uint8Array>,
  silenceMs: number,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const close = () => {
    // An aborted or broken body refuses the cancel too; it is closed either way.
    reader.cancel().catch(() => undefined);
  };
  try {
    for (;;) {
      const timer = setTimeout(close, silenceMs);
      const { done, value } = await reader.read().finally(() => {
        clearTimeout(timer);
      });
      if (done) return;
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    close();
  }
}
