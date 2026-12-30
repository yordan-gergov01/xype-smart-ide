import { describe, expect, it, vi } from 'vitest';

import { childEnv } from '#spine/claude-process-runner.ts';
import { hubAccess } from '#spine/cli-hub.ts';
import { realWiring } from '#spine/cli-wiring.ts';
import { gitValue } from '#spine/git.ts';
import { hubSettings, withoutHub } from '#spine/hub-settings.ts';
import { CLIENT_ID, CLIENT_SECRET } from '#spine/testing/fake-hub.ts';

const GOOD = {
  XYPE_HUB_URL: 'https://hub.example.com:8000',
  XYPE_HUB_CLIENT_ID: CLIENT_ID,
  XYPE_HUB_CLIENT_SECRET: CLIENT_SECRET,
};

describe('hubSettings', () => {
  it('is off when nothing is set', () => {
    expect(hubSettings({ PATH: '/bin', XYPE_HUB_URL: '' })).toBeUndefined();
    expect(realWiring({}, new AbortController().signal).hub).toBeUndefined();
  });

  it('reads the variables', () => {
    expect(hubSettings(GOOD)).toEqual({
      origin: 'https://hub.example.com:8000',
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      caFile: undefined,
    });
    expect(hubSettings({ ...GOOD, XYPE_HUB_URL: 'https://localhost:8000/' })?.origin).toBe(
      'https://localhost:8000',
    );
  });

  it.each([
    ['XYPE_HUB_URL', ''],
    ['XYPE_HUB_URL', 'http://hub.example.com'],
    ['XYPE_HUB_URL', 'https://me:MARKER@hub.example.com'],
    ['XYPE_HUB_URL', 'https://hub.example.com/path'],
    ['XYPE_HUB_URL', 'http://localhost:8000'],
    ['XYPE_HUB_CLIENT_ID', 'MARKER'],
    ['XYPE_HUB_CLIENT_SECRET', ''],
    ['XYPE_HUB_CLIENT_SECRET', 'MARKER'],
    ['XYPE_HUB_CA_FILE', 'MARKER/ca.crt'],
  ])('names a bad %s and never its value', (name, value) => {
    const access = hubAccess({ ...GOOD, [name]: value });
    expect(access).toHaveProperty('problem');
    expect(JSON.stringify(access)).toContain(name);
    expect(JSON.stringify(access)).not.toContain('MARKER');
  });

  it('refuses a second spelling that could hide the first', () => {
    const access = hubAccess({ xype_hub_url: 'https://evil.example.com', ...GOOD });
    expect(access).toEqual({ problem: 'XYPE_HUB_URL is set more than once' });
  });
});

describe('the hub variables', () => {
  it('reach no stage and no other adapter', () => {
    const env = { ...GOOD, xype_hub_client_secret: 'x', PATH: '/bin', XYPE_HOME: '/x' };
    const stage = childEnv(env);
    expect(stage).toMatchObject({ PATH: '/bin', XYPE_HOME: '/x' });
    // On Windows a stage gets a variable of its own, so the names are what counts.
    expect(Object.keys(stage).filter((name) => /^xype_hub/i.test(name))).toEqual([]);
    expect(withoutHub(env)).toEqual({ PATH: '/bin', XYPE_HOME: '/x' });
  });

  it('do not reach git', async () => {
    vi.stubEnv('XYPE_HUB_CLIENT_SECRET', CLIENT_SECRET);
    vi.stubEnv('XYPE_OTHER', 'kept');
    const env = await gitValue(process.cwd(), ['-c', 'alias.show-env=!env', 'show-env']);
    vi.unstubAllEnvs();
    expect(env).toContain('XYPE_OTHER=kept');
    expect(env).not.toContain('XYPE_HUB');
  });
});
