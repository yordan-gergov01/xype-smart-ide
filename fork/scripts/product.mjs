// The product overlay: what turns Code-OSS's product.json into XYPE Factory's.

const FORBIDDEN_KEYS = [
  'aiConfig',
  'enableTelemetry',
  'crashReporter',
  'appCenter',
  'updateUrl',
  'tasConfig',
  'voiceWsUrl',
];
const FORBIDDEN_HOSTS = /marketplace\.visualstudio\.com|gallery\.vsassets\.io|vscode-unpkg/i;

export class ProductInvalidError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'ProductInvalidError';
  }
}

/**
 * Overlay keys replace upstream's; `null` removes one. An overlay key upstream does not
 * know is an error unless listed in `added`, so a rename in a new release is noticed.
 *
 * @param {Record<string, unknown>} upstream
 * @param {Record<string, unknown>} overlay
 * @param {readonly string[]} [added]
 */
export function applyOverlay(
  upstream,
  overlay,
  added = ['extensionsGallery', 'linkProtectionTrustedDomains'],
) {
  const unknown = Object.keys(overlay).filter((key) => !(key in upstream) && !added.includes(key));
  if (unknown.length > 0) {
    throw new ProductInvalidError(`Upstream product.json has no: ${unknown.join(', ')}`);
  }
  const merged = Object.fromEntries(
    Object.entries({ ...upstream, ...overlay }).filter(([, value]) => value !== null),
  );
  assertPrivate(merged);
  return merged;
}

/**
 * No telemetry endpoint, no Microsoft update feed, and never Microsoft's marketplace, whose
 * terms allow only Microsoft's own products (ADR-0048).
 *
 * @param {Record<string, unknown>} product
 */
export function assertPrivate(product) {
  const present = FORBIDDEN_KEYS.filter((key) => (product[key] ?? null) !== null);
  if (present.length > 0) {
    throw new ProductInvalidError(`product.json must not set: ${present.join(', ')}`);
  }
  if (FORBIDDEN_HOSTS.test(JSON.stringify(product.extensionsGallery ?? {}))) {
    throw new ProductInvalidError("The gallery must not be Microsoft's marketplace.");
  }
}
