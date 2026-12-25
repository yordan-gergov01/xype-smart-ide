import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openOnlyOriginProxy, type OnlyOriginProxy } from '#spine/browser/only-origin-proxy.ts';

/** A server that sends back what it gets, and keeps every connection it had. */
async function echo() {
  const sockets: Socket[] = [];
  const server: Server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.pipe(socket);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, sockets, port: (server.address() as AddressInfo).port };
}

let own: Awaited<ReturnType<typeof echo>>;
let other: Awaited<ReturnType<typeof echo>>;
let proxy: OnlyOriginProxy;

beforeEach(async () => {
  [own, other] = [await echo(), await echo()];
  proxy = await openOnlyOriginProxy(`https://127.0.0.1:${String(own.port)}`);
});

afterEach(() => {
  proxy.close();
  for (const { server, sockets } of [own, other]) {
    server.close();
    for (const socket of sockets) socket.destroy();
  }
});

/** Sends `head` to the proxy; resolves with the open socket once it answered or closed. */
async function ask(head: string) {
  const socket = connect(Number(new URL(proxy.server).port), '127.0.0.1');
  socket.on('error', () => undefined);
  socket.setEncoding('utf8');
  const answer = new Promise<string>((done) => {
    socket.once('data', (text) => {
      done(String(text));
    });
    socket.once('close', () => {
      done('closed');
    });
  });
  socket.write(`${head}\r\nHost: x\r\n\r\n`);
  return { socket, answer: await answer };
}

const tunnelTo = (target: string) => ask(`CONNECT ${target} HTTP/1.1`);

// The browser contract runs against http on this machine; deployments are https, which
// reaches the proxy as a tunnel.
describe('the proxy of an https address', () => {
  it('carries bytes both ways to that address', async () => {
    const { socket, answer } = await tunnelTo(`127.0.0.1:${String(own.port)}`);
    expect(answer).toMatch(/^HTTP\/1\.1 200 /);
    socket.write('hello');
    expect(await once(socket, 'data')).toEqual(['hello']);
    socket.destroy();
  });

  it('closes a tunnel to any other address without connecting to it', async () => {
    const [mine, their] = [String(own.port), String(other.port)];
    const targets = [
      `127.0.0.1:${their}`,
      `localhost:${their}`,
      `127.0.0.1:${mine}@127.0.0.1:${their}`,
      `127.0.0.1`,
      `localhost:${mine}`,
      '',
    ];
    for (const target of targets) {
      expect([target, (await tunnelTo(target)).answer]).not.toEqual([
        target,
        expect.stringContaining('200'),
      ]);
    }
    expect(other.sockets).toHaveLength(0);
    expect(own.sockets).toHaveLength(0);
  });

  it('closes plain requests, to its own address too', async () => {
    for (const { port } of [own, other]) {
      const { answer } = await ask(`GET http://127.0.0.1:${String(port)}/ HTTP/1.1`);
      expect(answer).toBe('closed');
    }
    expect([...own.sockets, ...other.sockets]).toHaveLength(0);
  });

  it('leaves nothing open when the browser or the check ends', async () => {
    const target = `127.0.0.1:${String(own.port)}`;
    const left = await tunnelTo(target);
    const kept = await tunnelTo(target);
    const closed = own.sockets.map((socket) => once(socket, 'close'));
    left.socket.destroy();
    proxy.close();
    await Promise.all(closed);
    expect(kept.socket.destroyed || (await once(kept.socket, 'close'))).toBeTruthy();
  });
});
