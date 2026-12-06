// How this client cuts and scrubs code (ADR-0017): the chunker, its grammars and the
// shared scrub rules. The server indexes one version (`common_lib.merkle.CHUNKER_VERSION`,
// kept equal by a server test) and refuses a Hello from any other, so two clients that
// cut differently never rewrite the same index. A bump needs no migration: the next
// Merkle delta re-embeds exactly the chunks whose cut or content changed.

export const CHUNKER_VERSION = 1;

/**
 * SHA-256 over the scrub rules, the scrubbed chunks of the sample files (`samples.ts`,
 * plus a planted secret) and their Merkle root (`version.test.ts`). When a change alters it, bump `CHUNKER_VERSION` on both sides
 * and record the new value.
 */
export const CHUNKER_FINGERPRINT =
  '47f88c3f22178c32b997f25a11067d3aec1e47d33d4bfea162da04cc63799a9d';
