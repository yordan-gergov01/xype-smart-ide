import { afterEach } from 'vitest';

import { HubRelay } from './hub-relay.ts';
import type { Hub } from './hub.ts';
import { MessageHub } from './message-hub.ts';
import { RememberingHub } from './remembering-hub.ts';
import { hubContract, type HubWorld } from './testing/hub-contract.ts';
import { HubServer } from './testing/hub-server.ts';
import { jsonChannel } from './testing/json-channel.ts';
import { MemoryHub } from './testing/memory-hub.ts';
import { MemoryStore } from './testing/memory-store.ts';

const servers: HubServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

hubContract('MemoryHub', () => Promise.resolve(new MemoryHub()));
hubContract('HttpHub', start);
hubContract('RememberingHub over HttpHub', async () => {
  const server = await start();
  return worldOf(server, await RememberingHub.open(server.hub, new MemoryStore()));
});
hubContract('the IDE: page, relay, RememberingHub and HttpHub', async () => {
  const server = await start();
  const [page, extension] = jsonChannel();
  new HubRelay(await RememberingHub.open(server.hub, new MemoryStore()), extension);
  return worldOf(server, await MessageHub.connect(page));
});

async function start(): Promise<HubServer> {
  const server = await HubServer.start();
  servers.push(server);
  return server;
}

/** The same server behind another `Hub`. */
function worldOf(server: HubServer, hub: Hub): HubWorld {
  return {
    hub,
    emit: (type) => {
      server.emit(type);
    },
    dropStreams: () => {
      server.dropStreams();
    },
    revoke: () => {
      server.revoke();
      server.replies.set('auth/token', [401, { error: 'invalid_credentials' }]);
    },
    setDown: (down) => {
      server.setDown(down);
    },
  };
}
