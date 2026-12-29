import { describe, expect, it } from 'vitest';
import { PROGRAMS } from 'xype-config';

import { stopHandler } from '#spine/stop-signals.ts';

function pressed() {
  const seen = { aborts: 0, said: [] as string[], ended: [] as number[], time: 5 };
  const press = stopHandler({
    abort: () => (seen.aborts += 1),
    say: (text) => seen.said.push(text),
    end: (code) => seen.ended.push(code),
    now: () => seen.time,
  });
  return { seen, press };
}

describe('stopHandler', () => {
  it('stops the stage once and says to wait', () => {
    const { seen, press } = pressed();
    press();
    expect(seen).toMatchObject({ aborts: 1, ended: [] });
    expect(seen.said).toEqual([expect.stringMatching(/Stopping.*wait/)]);
  });

  it('does not cut the clean-up short on a second Ctrl+C', () => {
    const { seen, press } = pressed();
    press();
    press();
    seen.time += PROGRAMS.patienceMs - 1;
    press();
    expect(seen).toMatchObject({ aborts: 1, ended: [] });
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
    expect(seen).toMatchObject({ aborts: 1, ended: [130] });
  });
});
