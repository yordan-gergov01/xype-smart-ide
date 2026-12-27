import { isAbsolute } from 'node:path';

export interface HubAddress {
  /** `https://host[:port]`, without a path. */
  readonly origin: string;
  /** A CA certificate to trust instead of the system's, for a local hub (ADR-0036). */
  readonly caFile: string | undefined;
}

/** The hub from the person's settings; undefined while no address is set. */
export function hubAddress(url: string, caFile: string): HubAddress | undefined {
  const [address, ca] = [url.trim(), caFile.trim()];
  if (address === '') return undefined;
  const parsed = URL.canParse(address) ? new URL(address) : undefined;
  // HTTPS on this machine too: any program can take a free port while the hub is down, and
  // only the certificate tells them apart.
  if (parsed?.protocol !== 'https:' || `${parsed.origin}/` !== parsed.href) {
    throw new Error('xype.hub.url must be https://<host>, with nothing after it');
  }
  if (ca !== '' && !isAbsolute(ca)) throw new Error('xype.hub.caFile must be a full path');
  return { origin: parsed.origin, caFile: ca === '' ? undefined : ca };
}
