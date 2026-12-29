import { expect, it } from 'vitest';

import { decidingNames, signInEnvironment } from './environment.ts';

it('knows the variables a project may not set, in any case', () => {
  const names = [
    'USERPROFILE',
    'claude_config_dir',
    'https_proxy',
    'XYPE_HOME',
    'GIT_DIR',
    'TEMP',
    'NODE_PATH',
    'ProgramFiles',
    'DOCKER_HOST',
  ];
  expect(decidingNames([...names, 'PYTHONPATH', 'NODE_ENV', 'DATABASE_URL', 'HOMEPAGE'])).toEqual(
    names,
  );
});

it('gives the sign-in the whole environment but the hub’s part', () => {
  const env = { USERPROFILE: 'C:/me', XYPE_HUB_URL: 'https://hub.example', NODE_OPTIONS: '-r x' };
  expect(signInEnvironment({ ...env, EMPTY: undefined })).toEqual({
    USERPROFILE: 'C:/me',
    NODE_OPTIONS: '',
    NODE_TLS_REJECT_UNAUTHORIZED: '',
  });
});
