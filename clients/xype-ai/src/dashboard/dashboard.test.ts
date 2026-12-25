import { createServer, request, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { hubAddress } from './address.ts';
import { KeychainStore, type Secrets } from './credentials.ts';
import { nodeFetch } from './node-fetch.ts';
import { dashboardPage } from './page.ts';

describe('the address of the hub', () => {
  it('is an https origin and nothing more', () => {
    expect(hubAddress('', '')).toBeUndefined();
    expect(hubAddress(' https://hub.example/ ', '')).toEqual({
      origin: 'https://hub.example',
      caFile: undefined,
    });
    for (const url of [
      'http://localhost:8000',
      'https://a.example/x',
      'https://u:p@a.example',
      'hub',
    ]) {
      expect(() => hubAddress(url, '')).toThrow('xype.hub.url');
    }
    expect(() => hubAddress('https://localhost:8000', 'ca.crt')).toThrow('xype.hub.caFile');
  });
});

describe('the keychain', () => {
  const client = { clientId: 'xc_1', clientSecret: 'xcs_1' };
  const memory = (): Secrets & { readonly kept: Map<string, string> } => {
    const kept = new Map<string, string>();
    return {
      kept,
      get: (key) => Promise.resolve(kept.get(key)),
      store: (key, value) => Promise.resolve(void kept.set(key, value)),
      delete: (key) => Promise.resolve(void kept.delete(key)),
    };
  };

  it('keeps the client for the next window, but only for the same hub', async () => {
    const secrets = memory();
    const problem = vi.fn();
    const store = new KeychainStore(secrets, 'https://one.example', problem);
    await store.save(client);
    expect(await new KeychainStore(secrets, 'https://one.example', problem).load()).toEqual(client);
    expect(await new KeychainStore(secrets, 'https://two.example', problem).load()).toBeUndefined();
    await store.forget();
    expect([secrets.kept.size, problem.mock.calls.length]).toEqual([0, 0]);
  });

  it('survives a broken entry and a keychain that fails, without repeating the secret', async () => {
    const secrets = memory();
    secrets.kept.set('xype.hub.client', '{');
    const problem = vi.fn<(error: unknown) => void>();
    expect(await new KeychainStore(secrets, 'https://one.example', problem).load()).toBeUndefined();
    const broken = { ...secrets, store: () => Promise.reject(new Error('cannot store xcs_1')) };
    await new KeychainStore(broken, 'https://one.example', problem).save(client);
    expect(problem).toHaveBeenCalledOnce();
    expect(String(problem.mock.calls[0]?.[0])).not.toContain('xcs_1');
  });
});

describe('the page', () => {
  const sources = {
    cspSource: 'https://*.ide',
    addressOf: (file: string) => `https://x.ide/${file}`,
  };
  const built =
    '<meta http-equiv="Content-Security-Policy" content="connect-src &#39;self&#39;">' +
    '<script type="module" crossorigin src="./assets/index-a_1.js"></script>' +
    '<link rel="stylesheet" href="./assets/index-b.css">';

  it('takes its files from the IDE and may connect to nothing', () => {
    const page = dashboardPage(built, sources);
    expect(page).toContain('src="https://x.ide/assets/index-a_1.js"');
    expect(page).toContain('href="https://x.ide/assets/index-b.css"');
    expect(page).toContain("default-src 'none'; script-src https://*.ide; style-src");
    expect(page).not.toMatch(/connect-src|unsafe|"\.\//);
  });

  it('is refused without its policy or its script', () => {
    expect(() => dashboardPage(built.replace(/<meta[^>]*>/, ''), sources)).toThrow('not built');
    expect(() => dashboardPage(built.replaceAll('./', '/'), sources)).toThrow('not built');
  });
});

describe("Node's client as fetch", () => {
  const servers: Server[] = [];
  const serve = async (listener: RequestListener): Promise<string> => {
    const server = createServer(listener);
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  };
  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      server.close();
    }
  });

  it('sends the request and gives the status, the headers and the body', async () => {
    const url = await serve((asked, response) => {
      let text = '';
      asked.on('data', (part: Buffer) => (text += part.toString()));
      asked.on('end', () => {
        response.writeHead(429, { 'retry-after': '7' });
        response.end(`${asked.method ?? ''} ${asked.headers.authorization ?? ''} ${text}`);
      });
    });
    const headers = { authorization: 'Bearer a' };
    const answer = await nodeFetch(undefined, request)(url, {
      method: 'POST',
      headers,
      body: 'words',
    });
    expect([answer.status, answer.headers.get('retry-after')]).toEqual([429, '7']);
    expect(await answer.text()).toBe('POST Bearer a words');
  });

  it('refuses a redirect, which could carry the secret elsewhere', async () => {
    const paths: string[] = [];
    const url = await serve((asked, response) => {
      paths.push(asked.url ?? '');
      response.writeHead(307, { location: '/elsewhere' }).end();
    });
    await expect(nodeFetch(undefined, request)(url, {})).rejects.toThrow('redirect');
    expect(paths).toEqual(['/']);
  });

  it('speaks HTTPS only', async () => {
    await expect(nodeFetch()('http://127.0.0.1:1/', {})).rejects.toThrow('Protocol');
  });

  it('streams, and an abort ends the connection', async () => {
    const gone = vi.fn();
    const url = await serve((_request, response) => {
      response.on('close', gone);
      response.write('first');
    });
    const leave = new AbortController();
    const { body } = await nodeFetch(undefined, request)(url, { signal: leave.signal });
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first');
    leave.abort();
    await expect(reader.read()).rejects.toThrow();
    await vi.waitFor(() => {
      expect(gone).toHaveBeenCalled();
    });
  });
});
