import { isAbsolute } from 'node:path';

import { FactoryError } from '#spine/errors.ts';
import type { Env } from '#spine/find-program.ts';

/**
 * The hub's variables. The secret is only ever in the environment (the owner's choice,
 * ADR-0053): XYPE writes it nowhere, and no program the spine starts inherits any of these.
 */
export const HUB_VARIABLES = /^XYPE_HUB_/i;

export interface HubSettings {
  /** `https://host[:port]`, without a path. */
  readonly origin: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** A CA certificate to trust instead of the system's, for a local hub (ADR-0036). */
  readonly caFile: string | undefined;
}

/** `env` without the hub's variables: what every other adapter gets. */
export function withoutHub(env: Env): Env {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !HUB_VARIABLES.test(name)));
}

function originOf(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  // HTTPS on this machine too: any program can listen on a free port while the hub is down,
  // and only the certificate tells them apart.
  const safe = url?.protocol === 'https:';
  const bare = url !== undefined && `${url.origin}/` === url.href;
  if (!safe || !bare) {
    throw new FactoryError('XYPE_HUB_URL must be https://<host>, with nothing after it');
  }
  return url.origin;
}

/**
 * The hub from the environment; undefined when none of its variables is set. A refusal
 * names the variable, never its value.
 */
export function hubSettings(env: Env): HubSettings | undefined {
  const value = (name: string): string => {
    const keys = Object.keys(env).filter((key) => key.toUpperCase() === name);
    // Outside Windows `xype_hub_url` is another variable, which could hide the person's own.
    if (keys.length > 1) throw new FactoryError(`${name} is set more than once`);
    return (env[keys[0] ?? name] ?? '').trim();
  };
  const url = value('XYPE_HUB_URL');
  const clientId = value('XYPE_HUB_CLIENT_ID');
  const clientSecret = value('XYPE_HUB_CLIENT_SECRET');
  const caFile = value('XYPE_HUB_CA_FILE');
  if ([url, clientId, clientSecret].every((text) => text === '')) return undefined;
  const origin = originOf(url);
  if (!/^xc_[0-9a-f]{16}$/.test(clientId)) {
    throw new FactoryError('XYPE_HUB_CLIENT_ID is not a client id (xc_...)');
  }
  if (!/^xcs_[A-Za-z0-9_-]{16,76}$/.test(clientSecret)) {
    throw new FactoryError('XYPE_HUB_CLIENT_SECRET is not a client secret (xcs_...)');
  }
  if (caFile !== '' && !isAbsolute(caFile)) {
    throw new FactoryError('XYPE_HUB_CA_FILE must be an absolute path');
  }
  return { origin, clientId, clientSecret, caFile: caFile === '' ? undefined : caFile };
}
