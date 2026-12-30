import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import { endWhenGone, panelSide, type FromProgram } from '#spine/panel-channel.ts';

/** The channel as Node gives it; `heard` is what reached the panel. */
class FakeChannel extends EventEmitter {
  connected = true;
  readonly heard: FromProgram[] = [];
  send(message: FromProgram, done: (error: Error | null) => void): void {
    setTimeout(() => {
      this.heard.push(message);
      done(null);
    }, 5);
  }
  disconnect(): void {
    this.connected = false;
    this.emit('disconnect');
  }
}

function open() {
  const channel = new FakeChannel();
  let stops = 0;
  const side = panelSide(channel, () => {
    stops += 1;
  });
  return { channel, side, stops: () => stops };
}

describe('the program’s side of the channel', () => {
  it('takes the answer to the question that is open, and to no other', async () => {
    const { channel, side } = open();
    const first = side.questions.confirm('First?');
    channel.emit('message', { answer: true, id: 7 });
    channel.emit('message', { answer: false, id: 1 });
    expect(await first).toBe(false);
    const second = side.questions.confirm('Second?');
    channel.emit('message', { answer: true, id: 1 });
    channel.emit('message', { answer: 'yes', id: 2 });
    expect(await second).toBe(false);
    const third = side.questions.confirm('Third?');
    channel.emit('message', { answer: true, id: 3 });
    expect(await third).toBe(true);
  });

  it('stops when it is told to, and ignores what it does not know', () => {
    const { channel, stops } = open();
    for (const message of [null, 'stop', {}, { stop: 'now' }]) channel.emit('message', message);
    expect(stops()).toBe(0);
    channel.emit('message', { stop: true });
    expect(stops()).toBe(1);
  });

  it('takes a closed channel for a no and a stop', async () => {
    const { channel, side, stops } = open();
    const asked = side.questions.confirm('Go on?');
    channel.disconnect();
    expect(await asked).toBe(false);
    expect(stops()).toBe(1);
    expect(await side.questions.confirm('And now?')).toBe(false);
    side.say('nobody hears this');
    await side.finish();
  });

  it('closes only after the last line was sent, and asks for no typed words', async () => {
    const { channel, side } = open();
    side.say('one');
    side.say('two');
    await side.finish();
    expect(channel.heard).toEqual([{ say: 'one' }, { say: 'two' }]);
    expect(channel.connected).toBe(false);
    await expect(side.questions.ask('Why?')).rejects.toThrow('terminal');
    await expect(side.questions.line('Password', true)).rejects.toThrow('terminal');
  });

  it('ends the program some time after its IDE is gone, not before', async () => {
    const channel = new FakeChannel();
    let ends = 0;
    const end = (): void => {
      ends += 1;
    };
    endWhenGone(channel, end, 20);
    await sleep(40);
    expect(ends).toBe(0);
    channel.disconnect();
    expect(ends).toBe(0);
    await sleep(60);
    expect(ends).toBe(1);
  });

  it('is refused without a channel', () => {
    expect(() => panelSide({ on: () => undefined }, () => undefined)).toThrow('for the IDE only');
  });
});
