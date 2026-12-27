// `fetch` cannot be told to trust a local hub's CA, so the hub is reached through Node's
// own client. It does what `HttpHub` asks for and no more.

import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';

import type { HubFetch } from 'webview-ui/hub';

type Request = (
  url: string,
  options: RequestOptions,
  answer: (message: IncomingMessage) => void,
) => ClientRequest;

/**
 * Trusts `ca`, or without one the certificates the IDE trusts. It follows no redirect. The
 * tests' hub speaks plain HTTP, which `httpsRequest` refuses, so they bring a `request`.
 */
export function nodeFetch(ca?: string, request: Request = httpsRequest): HubFetch {
  return (url, { method = 'GET', headers, body, signal }) =>
    new Promise((done, fail) => {
      const options: RequestOptions = {
        method,
        headers: Object.fromEntries(new Headers(headers)),
        agent: false,
        // Whatever NODE_TLS_REJECT_UNAUTHORIZED says.
        rejectUnauthorized: true,
        ...(ca !== undefined && { ca }),
        ...(signal && { signal }),
      };
      const answer = (message: IncomingMessage): void => {
        // Through a promise: an answer that cannot be one must reject, not throw here.
        done(
          Promise.resolve(message)
            .then(responseOf)
            .catch((error: unknown) => {
              message.destroy();
              throw error;
            }),
        );
      };
      const sent = request(url, options, answer);
      sent.once('error', fail);
      // After a 101 Node drops the request without an error, and nothing else would follow.
      sent.once('upgrade', (_message, socket) => {
        socket.destroy();
        fail(new Error('the hub changed the protocol'));
      });
      sent.end(typeof body === 'string' ? body : undefined);
    });
}

function responseOf(message: IncomingMessage): Response {
  const status = message.statusCode ?? 0;
  if (status >= 300 && status < 400) throw new Error('the hub sent a redirect');
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    headers.set(name, Array.isArray(value) ? value.join(', ') : (value ?? ''));
  }
  const body = Readable.toWeb(message) as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}
