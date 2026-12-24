import { afterEach } from 'vitest';

import { hubContract } from './testing/hub-contract.ts';
import { HubServer } from './testing/hub-server.ts';
import { MemoryHub } from './testing/memory-hub.ts';

const servers: HubServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

hubContract('MemoryHub', () => Promise.resolve(new MemoryHub()));
hubContract('HttpHub', async () => {
  const server = await HubServer.start();
  servers.push(server);
  return server;
});
