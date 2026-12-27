// A stand-in for `claude` opened without a prompt, run as `node fake-claude-models.mjs <mode>
// <claude's arguments>`. `ok` answers the greeting; `refused` answers with an error; `old` does
// not know the flags; `silent` ends without an answer; `stuck` never answers; `leftover` ends but
// leaves a program that holds its output. It never touches the network.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [mode, ...args] = process.argv.slice(2);
if (mode === 'old' || !args.includes('--strict-mcp-config')) process.exit(1);
if (Object.keys(process.env).some((name) => /^ANTHROPIC_/i.test(name))) process.exit(2);

/** @param {object} message */
const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
/** @param {string} value @param {string | undefined} resolvedModel @param {string} description */
const row = (value, resolvedModel, description) => ({
  value,
  resolvedModel,
  displayName: value,
  description,
});

for await (const line of createInterface({ input: process.stdin })) {
  const { type, request_id, request } = JSON.parse(line);
  // A prompt would be paid for: the real one must never get any.
  if (type !== 'control_request' || request.subtype !== 'initialize') process.exit(3);
  if (mode === 'silent') process.exit(0);
  if (mode === 'stuck') continue;
  if (mode === 'leftover') {
    const hold = ['-e', 'setTimeout(() => {}, 20000)'];
    spawn(process.execPath, hold, { stdio: ['ignore', 'inherit', 'ignore'] }).unref();
    process.exit(0);
  }
  if (mode === 'refused') {
    say({ type: 'control_response', response: { subtype: 'error', request_id, error: 'no' } });
    continue;
  }
  say({ type: 'system', subtype: 'status' });
  const models = [
    row('default', 'claude-opus-5-6', 'The default'),
    row('opus', 'claude-opus-5-6', 'For complex work'),
    row('sonnet', 'claude-sonnet-5-6', 'For everyday tasks'),
    row('--bad', undefined, 'Not a name'),
  ];
  const account = { email: 'sample@example.invalid' };
  const response = { subtype: 'success', request_id, response: { commands: [], models, account } };
  say({ type: 'control_response', response });
}
