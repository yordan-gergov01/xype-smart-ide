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

  it('hands on what the person types, and takes a closed box for a stop', async () => {
    const { channel, side } = open();
    const name = side.questions.line('Name: ', false);
    const password = side.questions.line('Password: ', true);
    const commands = side.questions.ask('Which commands?');
    channel.emit('message', { answer: ' as typed ', id: 1 });
    channel.emit('message', { answer: false, id: 2 });
    channel.emit('message', { answer: 'one\ntwo\n', id: 3 });
    expect(await name).toBe(' as typed ');
    await expect(password).rejects.toThrow('Stopped.');
    expect(await commands).toBe('one\ntwo');
    side.showCode('ABCD-1234');
    const long = side.questions.line('Long: ', false);
    channel.emit('message', { answer: 'x'.repeat(40_000), id: 4 });
    await expect(long).rejects.toThrow('too long');
    // A word is no yes.
    const yes = side.questions.confirm('Sure?');
    channel.emit('message', { answer: 'true', id: 5 });
    expect(await yes).toBe(false);
    await side.finish();
    expect(channel.heard.map((said) => ('as' in said ? said.as : said))).toEqual([
      'line',
      'hidden',
      'lines',
      { code: 'ABCD-1234' },
      'line',
      'yes',
    ]);
    await expect(side.questions.ask('Anyone?')).rejects.toThrow('Stopped.');
  });

  it('takes no answer after a stop, neither to an open question nor to a new one', async () => {
    const { channel, side } = open();
    const password = side.questions.line('Password: ', true);
    channel.emit('message', { stop: true });
    channel.emit('message', { answer: 'typed too late', id: 1 });
    await expect(password).rejects.toThrow('Stopped.');
    expect(await side.questions.confirm('Go on?')).toBe(false);
  });

  it('closes only after the last line was sent', async () => {
    const { channel, side } = open();
    side.say('one');
    side.say('two');
    await side.finish();
    expect(channel.heard).toEqual([{ say: 'one' }, { say: 'two' }]);
    expect(channel.connected).toBe(false);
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
