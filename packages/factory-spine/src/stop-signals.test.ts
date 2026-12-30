import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';
import { PROGRAMS } from 'xype-config';

import { stopHandler } from '#spine/stop-signals.ts';

function pressed() {
  const seen = { aborts: 0, said: [] as string[], ended: 0, time: 5 };
  const press = stopHandler({
    abort: () => (seen.aborts += 1),
    say: (text) => seen.said.push(text),
    end: () => {
      seen.ended += 1;
    },
    now: () => seen.time,
  });
  return { seen, press };
}

describe('stopHandler', () => {
  it('stops the stage once and says to wait', () => {
    const { seen, press } = pressed();
    press();
    expect(seen).toMatchObject({ aborts: 1, ended: 0 });
    expect(seen.said).toEqual([expect.stringMatching(/Stopping.*wait/)]);
  });

  it('does not cut the clean-up short on a second Ctrl+C', () => {
    const { seen, press } = pressed();
    press();
    press();
    seen.time += PROGRAMS.patienceMs - 1;
    press();
    expect(seen).toMatchObject({ aborts: 1, ended: 0 });
    expect(seen.said.slice(1)).toEqual([
      expect.stringContaining('in 60 s'),
      expect.stringContaining('in 1 s'),
    ]);
  });

  it('ends a clean-up that hangs', () => {
    const { seen, press } = pressed();
    press();
    seen.time += PROGRAMS.patienceMs;
    press();
    expect(seen).toMatchObject({ aborts: 1, ended: 1 });
  });
});

describe('endNow', () => {
  it('ends the program although work of its threads goes on', () => {
    const at = JSON.stringify(new URL('stop-signals.ts', import.meta.url).href);
    // As a file call on a drive that no longer answers: `process.exit` waits for it.
    const code = `
      import { pbkdf2 } from 'node:crypto';
      import { endNow } from ${at};
      pbkdf2('a', 'b', 60_000_000, 64, 'sha512', () => undefined);
      setTimeout(endNow, 100);`;
    const args = ['--input-type=module', '-e', code];
    const ended = spawnSync(process.execPath, args, { timeout: 8000, encoding: 'utf8' });
    expect(ended.error).toBeUndefined();
    // A program that broke down would say so.
    expect(ended.stderr).toBe('');
    expect(ended.status === 0 && ended.signal === null).toBe(false);
  }, 20_000);
});
