import { describe, expect, it } from 'vitest';

import {
  afterFailure,
  isHopeless,
  NO_TURNS,
  settled,
  sizeAfter,
  toBack,
  turnsNow,
} from '#spine/triage-turns.ts';

describe('the turns of reports', () => {
  it('keeps places: what comes later cannot push anything back', () => {
    const first = turnsNow(NO_TURNS, [[], ['g1', 'g2'], ['j1']]);
    expect(first.order).toEqual(['g1', 'j1', 'g2']);
    const flood = Array.from({ length: 50 }, (_, at) => `x${String(at)}`);
    const later = turnsNow(first, [[], [...flood, 'g2'], ['j1']]);
    expect(later.order.slice(0, 3)).toEqual(['j1', 'g2', 'x0']);
  });

  it('gives everybody a turn while an outsider reports again before every look', () => {
    const honest = Array.from({ length: 14 }, (_, at) => `h${String(at)}`);
    let turns = turnsNow(NO_TURNS, [['bad', ...honest]]);
    turns = afterFailure(turns, turns.order, 15);
    const reached = new Set<string>();
    for (let look = 0; look < 20; look += 1) {
      const waiting = [...turns.order, `new${String(look)}`];
      turns = turnsNow(turns, [waiting]);
      const times = turns.failed.get(turns.order[0] ?? '') ?? 0;
      const same = turns.order.filter((key) => (turns.failed.get(key) ?? 0) === times);
      const batch = same.slice(0, sizeAfter(times, 15));
      if (batch.includes('bad')) turns = afterFailure(turns, batch, 15);
      else {
        for (const key of batch) reached.add(key);
        turns = settled(turns, batch, { forgiven: true });
      }
    }
    expect(honest.filter((key) => !reached.has(key))).toEqual([]);
  });

  it('leaves a report to a person after it failed alone twice, and looks at it alone later', () => {
    const turns = turnsNow(NO_TURNS, [['a']]);
    expect(isHopeless(turns, ['a'], 15)).toBe(false);
    const once = afterFailure(turns, ['a'], 15);
    expect(isHopeless(once, ['a'], 15)).toBe(true);
    const left = settled(once, ['a'], { forgiven: false });
    const changed = turnsNow(turnsNow(left, [[]], { listed: ['a'] }), [['a', 'b']]);
    expect(sizeAfter(changed.failed.get('a') ?? 0, 15)).toBe(1);
    expect(turnsNow(left, [[]]).failed.size).toBe(0);
  });

  it.each([1, 2, 15, 16, 50])('needs two failures alone when a look takes %i', (most) => {
    let turns = turnsNow(NO_TURNS, [['a']]);
    while (sizeAfter(turns.failed.get('a') ?? 0, most) > 1) {
      turns = afterFailure(turns, ['a', 'b'], most);
    }
    expect(isHopeless(turns, ['a'], most)).toBe(false);
    expect(isHopeless(afterFailure(turns, ['a'], most), ['a'], most)).toBe(true);
  });

  it('puts what could not be read behind the others', () => {
    expect(toBack({ ...NO_TURNS, order: ['a', 'b', 'c'] }, ['a']).order).toEqual(['b', 'c', 'a']);
  });
});
