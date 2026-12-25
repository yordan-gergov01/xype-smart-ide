import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

export interface OnlyOriginProxy {
  /** `http://127.0.0.1:<port>`, for the browser's proxy setting. */
  readonly server: string;
  close(): void;
}

const portOf = (url: URL): number =>
  url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);

/** An IPv6 host without its brackets, as sockets want it. */
const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '');

/** Joins two sockets; when one ends or breaks, so does the other. */
function join(a: Duplex, b: Duplex): void {
  a.pipe(b).pipe(a);
  for (const [one, other] of [
    [a, b],
    [b, a],
  ] as const) {
    one.on('error', () => other.destroy());
    one.on('close', () => other.destroy());
  }
}

/**
 * The browser's only way out: a proxy on this machine that connects to one origin and closes
 * every other request. The browser sends all its traffic here (redirects, frames, workers,
 * web sockets, its own background calls), so no kind of request has to be thought of.
 */
export async function openOnlyOriginProxy(address: string): Promise<OnlyOriginProxy> {
  const origin = new URL(address);
  const [host, port] = [hostOf(origin), portOf(origin)];

  const plain = (from: IncomingMessage, to: ServerResponse): void => {
    const url = URL.parse(from.url ?? '');
    if (url === null || origin.protocol !== 'http:' || url.origin !== origin.origin) {
      from.socket.destroy();
      return;
    }
    const headers = { ...from.headers };
    delete headers['proxy-connection'];
    const path = `${url.pathname}${url.search}`;
    const onward = request({ host, port, method: from.method, path, headers }, (answer) => {
      to.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
      answer.pipe(to);
      answer.on('error', () => to.destroy());
    });
    // Closed without an answer, so the browser never takes the proxy's words for the page.
    onward.on('error', () => from.socket.destroy());
    to.on('close', () => onward.destroy());
    from.pipe(onward);
  };

  const tunnel = (from: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => undefined);
    const url = URL.parse(`tunnel://${from.url ?? ''}`);
    if (url === null || hostOf(url).toLowerCase() !== host || Number(url.port) !== port) {
      socket.destroy();
      return;
    }
    const onward = connect({ host, port }, () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
      onward.write(head);
      join(socket, onward);
    });
    // Before it is connected too: the browser may give up first.
    onward.on('error', () => socket.destroy());
    socket.on('close', () => onward.destroy());
  };

  return listen(createServer(plain).on('connect', tunnel));
}

/** Listens on this machine only; `close` also ends what is still open. */
async function listen(server: Server): Promise<OnlyOriginProxy> {
  const sockets = new Set<Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done, failed) => {
    server.once('error', failed).listen(0, '127.0.0.1', done);
  });
  return {
    server: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
