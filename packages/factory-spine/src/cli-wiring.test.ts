import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { askLine, askText, askYesNo } from '#spine/cli-wiring.ts';

function typed(text: string): { input: PassThrough; output: PassThrough } {
  const terminal = { input: new PassThrough(), output: new PassThrough() };
  terminal.input.write(text);
  return terminal;
}

describe('asking in the terminal', () => {
  it('keeps every line of an answer, blank ones too, up to a lone dot', async () => {
    const answer = askText(typed('1. yes.\n\n2. the second one\n.\nlate\n'), 'Your answers');
    await expect(answer).resolves.toBe('1. yes.\n\n2. the second one');
  });

  it('takes what was typed when the input ends', async () => {
    const terminal = typed('one\n');
    terminal.input.end();
    await expect(askText(terminal, 'Your answers')).resolves.toBe('one');
  });

  it('stops the command on Ctrl+C instead of taking it for an answer', async () => {
    const terminal = typed('one\n');
    Object.assign(terminal.output, { isTTY: true });
    const answer = askText(terminal, 'Your answers');
    terminal.input.write('\u0003');
    await expect(answer).rejects.toThrow('Stopped.');
  });

  it('reads a hidden line exactly as typed and shows none of it', async () => {
    const terminal = typed('');
    let shown = '';
    terminal.output.setEncoding('utf8').on('data', (chunk: string) => (shown += chunk));
    const answer = askLine(terminal, 'Password: ', true);
    terminal.input.write(' pä"ss w\\');
    terminal.input.write('X\u007Frd \r');
    await expect(answer).resolves.toBe(' pä"ss w\\rd ');
    expect(shown).toBe('Password: \n');
    await expect(askLine(typed('name\r'), 'Name: ', false)).resolves.toBe('name');
  });

  it('stops at Ctrl+C and at the end of the input instead of taking half a line', async () => {
    const terminal = typed('');
    const stopped = askLine(terminal, 'Password: ', true);
    terminal.input.write('half\u0003');
    await expect(stopped).rejects.toThrow('Stopped.');
    const ended = typed('');
    const none = askLine(ended, 'Password: ', true);
    ended.input.end();
    await expect(none).rejects.toThrow('Stopped.');
  });

  it('agrees only on y or yes', async () => {
    await expect(askYesNo(typed('Yes\n'), 'Run?')).resolves.toBe(true);
    await expect(askYesNo(typed('\n'), 'Run?')).resolves.toBe(false);
    await expect(askYesNo(typed('yesterday\n'), 'Run?')).resolves.toBe(false);
  });
});
