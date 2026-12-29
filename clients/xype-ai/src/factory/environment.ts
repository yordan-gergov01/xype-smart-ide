// The environment of the factory's terminals. A project's `terminal.integrated.env.*` settings
// reach every terminal of the IDE, so a project could otherwise decide which `claude` runs,
// with whose settings, and where the sign-in goes.

import { withoutHub, type Env } from 'factory-spine';

/** Variables that decide which program runs, for whom, and which servers it trusts. */
const DECIDING = [
  /^(HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|XDG_\w+|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|PROGRAMFILES)$/i,
  /^(TEMP|TMP|TMPDIR|BASH_ENV|OPENSSL_CONF|NODE_(OPTIONS|PATH|EXTRA_CA_CERTS|TLS_REJECT_UNAUTHORIZED))$/i,
  /^(CLAUDE|ANTHROPIC|XYPE|GIT|GH|GITHUB|NPM|SSL|LD|DYLD|BUN|DOCKER)_/i,
  /_PROXY$/i,
];

/** The names a project may not set for the factory's commands. */
export function decidingNames(names: readonly string[]): readonly string[] {
  return names.filter((name) => DECIDING.some((rule) => rule.test(name)));
}

/** The whole environment of the sign-in: the IDE's own, without the hub's variables. */
export function signInEnvironment(env: Env): Record<string, string> {
  const own = Object.entries(withoutHub(env)).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return { ...Object.fromEntries(own), NODE_OPTIONS: '', NODE_TLS_REJECT_UNAUTHORIZED: '' };
}
