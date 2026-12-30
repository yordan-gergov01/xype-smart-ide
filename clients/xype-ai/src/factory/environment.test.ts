import { expect, it } from 'vitest';

import { signInEnvironment } from './environment.ts';

it('gives the sign-in the whole environment but the hub’s part', () => {
  const env = { USERPROFILE: 'C:/me', XYPE_HUB_URL: 'https://hub.example', NODE_OPTIONS: '-r x' };
  expect(signInEnvironment({ ...env, EMPTY: undefined })).toEqual({
    USERPROFILE: 'C:/me',
    NODE_OPTIONS: '',
    NODE_TLS_REJECT_UNAUTHORIZED: '',
  });
});
