import { runInNewContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { SERVER_NAME } from '#spine/box/registry-proxy.ts';

const nameIn = runInNewContext(`${SERVER_NAME}; nameIn`) as (hello: Buffer) => string | undefined;

const short = (value: number): Buffer => Buffer.from([value >> 8, value & 255]);
const sized = (body: Buffer): Buffer => Buffer.concat([short(body.length), body]);
const extension = (type: number, body: Buffer): Buffer => Buffer.concat([short(type), sized(body)]);
/** One entry of a list of server names; type 0 is a host. */
const entry = (name: string, type = 0): Buffer =>
  Buffer.concat([Buffer.from([type]), sized(Buffer.from(name))]);
const names = (...entries: Buffer[]): Buffer => extension(0, sized(Buffer.concat(entries)));

const record = (part: Buffer): Buffer => Buffer.concat([Buffer.from([22, 3, 1]), sized(part)]);

function hello(...extensions: Buffer[]): Buffer {
  const start = Buffer.alloc(2 + 32);
  const rest = [Buffer.from([0]), sized(Buffer.from([0x13, 0x01])), Buffer.from([1, 0])];
  const body = Buffer.concat([start, ...rest, sized(Buffer.concat(extensions))]);
  return record(Buffer.concat([Buffer.from([1, 0]), sized(body)]));
}

describe('the server name the proxy goes by', () => {
  const other = extension(10, Buffer.from([0, 2, 0, 29]));

  it('is the one name of the first message', () => {
    expect(nameIn(hello(other, names(entry('Registry.npmjs.org')), other))).toBe(
      'registry.npmjs.org',
    );
  });

  it('is not known before the message is whole', () => {
    const whole = hello(names(entry('pypi.org')));
    expect(nameIn(whole.subarray(0, 3))).toBeUndefined();
    expect(nameIn(whole.subarray(0, -1))).toBeUndefined();
  });

  it('is refused when the message goes on in a second record', () => {
    const whole = hello(names(entry('pypi.org')), extension(0xfe0d, Buffer.alloc(8))).subarray(5);
    const split = [whole.subarray(0, -12), whole.subarray(-12)].map(record);
    expect(nameIn(Buffer.concat(split))).toBe('');
  });

  it('is refused when another name could be meant', () => {
    const allowed = entry('pypi.org');
    const refused = [
      hello(other),
      hello(names(entry('pypi.org', 1), entry('attacker.example'))),
      hello(names(allowed, entry('attacker.example'))),
      hello(names(allowed), names(entry('attacker.example'))),
      hello(names(allowed), extension(0xfe0d, Buffer.alloc(8))),
      Buffer.from('GET / HTTP/1.1\r\n'),
    ];
    expect(refused.map(nameIn)).toEqual(refused.map(() => ''));
  });
});
