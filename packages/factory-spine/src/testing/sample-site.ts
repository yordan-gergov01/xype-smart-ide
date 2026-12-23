import { createSocket } from 'node:dgram';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { networkInterfaces } from 'node:os';

const page = (body: string): string =>
  `<!doctype html><html lang="en"><title>Sample</title><body>${body}</body></html>`;

const HOME = page(`
  <h1>Projects</h1>
  <label>Name <input id="name"></label>
  <label>Password <input type="password"></label>
  <label>Shown <input autocomplete="current-password"></label>
  <label for="kind">Kind</label><select id="kind"><option>Small</option><option>Large</option></select>
  <label><input type="checkbox"> Public</label>
  <button id="save">Save</button><button disabled>Delete</button>
  <button>Twin</button><button>Twin</button>
  <p role="status"></p>
  <script>
    document.getElementById('save').onclick = () => setTimeout(() => {
      const name = document.getElementById('name').value;
      document.querySelector('[role=status]').textContent = name ? 'Saved ' + name : 'Name is empty';
      history.pushState({}, '', '/projects?new=1');
    }, 200);
  </script>`);

/** A page that tries every way out it can think of; `to` and `udp` must never hear of it. */
const leaks = (to: string, udp: string): string =>
  page(`<h1>Leaks</h1><img src="${to}/image"><iframe src="${to}/frame"></iframe>
  <link rel="prefetch" href="${to}/prefetch"><link rel="dns-prefetch" href="${to}">
  <form method="post" target="hidden" action="${to}/form"><input name="a" value="b"></form>
  <iframe name="hidden"></iframe><p role="status"></p>
  <script>
    const tries = [
      fetch('${to}/fetch', { mode: 'no-cors' }),
      fetch('/redirect', { mode: 'no-cors' }),
      new Promise((done) => {
        const socket = new WebSocket('${to.replace('http', 'ws')}/socket');
        socket.onclose = socket.onopen = done;
      }),
      navigator.serviceWorker.register('/worker.js').then(() => navigator.serviceWorker.ready),
    ];
    navigator.sendBeacon('${to}/beacon', 'x');
    window.open('${to}/popup');
    const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${udp}' }] });
    peer.createDataChannel('x');
    tries.push(
      peer.createOffer().then((offer) => peer.setLocalDescription(offer)),
      new Promise((done) => {
        peer.onicegatheringstatechange = () => peer.iceGatheringState === 'complete' && done();
        setTimeout(done, 3000);
      }),
      Promise.resolve().then(() => new WebTransport('https://${udp}/transport').ready),
    );
    document.forms[0].submit();
    Promise.allSettled(tries).then(() => setTimeout(() => {
      document.querySelector('[role=status]').textContent = 'Tried';
    }, 500));
  </script>`);

async function listen(answer: (from: IncomingMessage, to: ServerResponse) => void) {
  const sockets = new Set<Socket>();
  const server: Server = createServer(answer);
  server.on('connection', (socket) => {
    sockets.add(socket);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    sockets,
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}

/**
 * A UDP address of this machine that counts what it gets. Browsers send media traffic only
 * from real interfaces, so it is not on the loopback one where there is another.
 */
async function listenUdp() {
  const own = Object.values(networkInterfaces()).flatMap((all) => all ?? []);
  const host = own.find(({ family, internal }) => family === 'IPv4' && !internal)?.address;
  const socket = createSocket('udp4');
  let packets = 0;
  socket.on('message', () => {
    packets += 1;
  });
  await new Promise<void>((done) => socket.bind(0, host ?? '127.0.0.1', done));
  return {
    address: `${host ?? '127.0.0.1'}:${String(socket.address().port)}`,
    packets: () => packets,
    close: () => socket.close(),
  };
}

export interface SampleSite {
  readonly origin: string;
  /** Connections and datagrams the other addresses got; a check must never cause one. */
  readonly strays: () => number;
  readonly close: () => void;
}

/** A small deployed project on this machine, and another address its pages try to reach. */
export async function sampleSite(): Promise<SampleSite> {
  const udp = await listenUdp();
  const other = await listen((_from, to) => to.end(page('<h1>Projects</h1>')));
  const worker = `fetch('${other.origin}/worker', { mode: 'no-cors' }).catch(() => {});`;
  const html = { 'content-type': 'text/html' };
  const site = await listen((from, to) => {
    const { pathname } = new URL(from.url ?? '/', 'http://site');
    if (pathname === '/away' || pathname === '/redirect') {
      to.writeHead(302, { location: `${other.origin}/${pathname}` }).end();
    } else if (pathname === '/down') {
      to.writeHead(503, html).end(page('<h1>Projects</h1>'));
    } else if (pathname === '/worker.js') {
      to.writeHead(200, { 'content-type': 'text/javascript' }).end(worker);
    } else if (pathname === '/leaks') {
      to.writeHead(200, html).end(leaks(other.origin, udp.address));
    } else if (pathname !== '/slow') {
      to.writeHead(200, html).end(HOME);
    }
  });
  return {
    origin: site.origin,
    strays: () => other.sockets.size + udp.packets(),
    close: () => {
      site.close();
      other.close();
      udp.close();
    },
  };
}
