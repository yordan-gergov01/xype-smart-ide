import { describe, expect, it } from 'vitest';

import { BoxSettingsError, commandWords, parseBoxSettings } from '#spine/box/settings.ts';

const one = (command: unknown): string => JSON.stringify({ commands: { test: command } });

describe('box.json', () => {
  it('reads commands and hosts, with the narrow answer for what is left out', () => {
    const text = JSON.stringify({
      commands: { test: { run: 'npm test --' } },
      hosts: ['a.example.com'],
    });
    const { commands, hosts } = parseBoxSettings(text);
    expect(commands.get('test')).toEqual({
      run: 'npm test --',
      dir: '',
      args: false,
      network: false,
      about: '',
    });
    expect(hosts).toEqual(['a.example.com']);
    expect(parseBoxSettings('{}').commands.size).toBe(0);
  });

  it.each([
    ['no JSON', '{'],
    ['a list', '[]'],
    ['an unknown field', '{"image":"x"}'],
    ['an unknown field of a command', one({ run: 'x', sudo: true })],
    ['a command without a line', one({})],
    ['two lines', one({ run: 'a\nb' })],
    ['a folder outside', one({ run: 'x', dir: '../up' })],
    ['an absolute folder', one({ run: 'x', dir: '/etc' })],
    ['words for a switch', one({ run: 'x', network: 'yes' })],
    ['a name the box has', '{"commands":{"remove":{"run":"x"}}}'],
    ['the name install', '{"commands":{"install":{"run":"x"}}}'],
    ['a name with a space', '{"commands":{"a b":{"run":"x"}}}'],
    ['an address as a host', '{"hosts":["https://example.com"]}'],
    ['every host', '{"hosts":["*"]}'],
    ['an IP address', '{"hosts":["169.254.169.254"]}'],
    ['too much', `{"hosts":["${'a'.repeat(70_000)}"]}`],
  ])('refuses %s', (_name, text) => {
    expect(() => parseBoxSettings(text)).toThrow(BoxSettingsError);
  });

  it('keeps an agent\u2019s words out of the shell line', () => {
    const command = { run: 'npm test --', dir: "a'b", args: true, network: false, about: '' };
    const words = commandWords(command, ['$(id)', '; rm x']);
    expect(words.slice(0, 2)).toEqual(['sh', '-c']);
    expect(words[2]).toBe(`cd './a'\\''b' || exit 1; npm test -- "$@"`);
    expect(words.slice(3)).toEqual(['sh', '$(id)', '; rm x']);
  });
});
