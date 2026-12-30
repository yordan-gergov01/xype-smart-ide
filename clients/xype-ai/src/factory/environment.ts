// The environment of the factory's programs: the IDE's own, which no setting of a project reaches.

import { withoutHub, type Env } from 'factory-spine';

/** The whole environment of the sign-in: the IDE's own, without the hub's variables. */
export function signInEnvironment(env: Env): Record<string, string> {
  const own = Object.entries(withoutHub(env)).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return { ...Object.fromEntries(own), NODE_OPTIONS: '', NODE_TLS_REJECT_UNAUTHORIZED: '' };
}
