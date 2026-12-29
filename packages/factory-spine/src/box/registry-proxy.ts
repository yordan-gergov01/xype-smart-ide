/** The part of the proxy that reads which server a connection asks for. */
export const SERVER_NAME = `// The server name of a TLS ClientHello: undefined while it is not whole, '' without exactly one
// that can be read. A second name, or an encrypted one, could be the one a server goes by.
function nameIn(hello) {
  if (hello.length < 5) return undefined;
  if (hello[0] !== 22) return '';
  const end = 5 + hello.readUInt16BE(3);
  if (hello.length < end) return undefined;
  // Nothing of it may stand in a second record, which would not be looked at.
  if (hello[5] !== 1 || hello.readUIntBE(6, 3) !== end - 9) return '';
  let at = 5 + 4 + 2 + 32;
  at += 1 + hello[at];
  at += 2 + hello.readUInt16BE(at);
  at += 1 + hello[at] + 2;
  let name = '';
  while (at + 4 <= end) {
    const [type, size] = [hello.readUInt16BE(at), hello.readUInt16BE(at + 2)];
    if (type === 0xfe0d) return '';
    if (type === 0) {
      const length = hello.readUInt16BE(at + 7);
      const only = hello.readUInt16BE(at + 4) === length + 3 && size === length + 5;
      if (name !== '' || !only || hello[at + 6] !== 0) return '';
      name = hello.toString('latin1', at + 9, at + 9 + length).toLowerCase();
    }
    at += 4 + size;
  }
  return name;
}
`;

/**
 * The only way out while libraries are installed: a program in a container of its own that
 * joins HTTPS connections to the named hosts and closes everything else. The server name in
 * the first TLS message has to be the same host: many hosts share the addresses of one
 * network, and another name would reach another of them. It is handed to `node -e` as text, so
 * it needs no file in that container. Its arguments are how long it lives, then the hosts.
 */
export const REGISTRY_PROXY = `
const { createServer } = require('node:http');
const { connect } = require('node:net');
const [life, ...names] = process.argv.slice(1);
const hosts = new Set(names);
setTimeout(() => process.exit(0), Number(life));

${SERVER_NAME}
function join(socket, host, head) {
  let seen = head;
  const read = (chunk) => {
    seen = Buffer.concat([seen, chunk]);
    let name;
    try { name = nameIn(seen); } catch { name = ''; }
    if (name === undefined && seen.length < 65536) return;
    socket.off('data', read);
    socket.pause();
    if (name !== host) { socket.destroy(); return; }
    const onward = connect(443, host, () => {
      onward.write(seen);
      socket.pipe(onward).pipe(socket);
    });
    onward.on('error', () => socket.destroy());
    socket.on('close', () => onward.destroy());
    onward.on('close', () => socket.destroy());
  };
  socket.on('data', read);
}

createServer((_, answer) => { answer.writeHead(403).end(); })
  .on('connect', (request, socket, head) => {
    socket.on('error', () => {});
    const [host, port] = String(request.url).toLowerCase().split(':');
    if (!hosts.has(host) || port !== '443') {
      socket.end('HTTP/1.1 403 Forbidden\\r\\n\\r\\n');
      return;
    }
    socket.write('HTTP/1.1 200 Connection established\\r\\n\\r\\n');
    join(socket, host, head);
  })
  .listen(3128, () => console.log('ready'));
`;

/** Runs the proxy; pinned, and never the project's own image. */
export const PROXY_IMAGE =
  'node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f';

const AT = 'http://xype-proxy:3128';
const [PROXY_HOST, PROXY_PORT] = ['xype-proxy', '3128'];

/** How package managers are told of the proxy; Java's do not read the usual variables. */
export const PROXY_ENV: Readonly<Record<string, string>> = {
  HTTP_PROXY: AT,
  HTTPS_PROXY: AT,
  http_proxy: AT,
  https_proxy: AT,
  JAVA_TOOL_OPTIONS: `-Dhttps.proxyHost=${PROXY_HOST} -Dhttps.proxyPort=${PROXY_PORT}`,
};
