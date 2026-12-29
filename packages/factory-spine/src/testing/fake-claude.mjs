// A stand-in for the `claude` binary, run as `node fake-claude.mjs <recording> <claude
// args...>`. It checks the flags the runner must pass (the pack guard included), refuses
// billing variables, then prints the recorded session, each line in two writes so readers
// must join them, and the last line without a newline. It never touches the network.
//
// Instruction lines in a recording (never printed): `fake_pause` ({ ms }) waits,
// `fake_exit` ({ code }) ends early, `fake_grandchild` starts a process that keeps the
// output pipe open after this one exits.
//
// The billing names are a deliberate copy of the runner's rules: if the runner's scrub
// ever fails, this fake refuses the run (runner.test.ts checks both agree).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const BILLING = [/^ANTHROPIC_/, /^CLAUDE_CODE_USE_/, /^AWS_BEARER_TOKEN_BEDROCK$/];

const [recording, ...args] = process.argv.slice(2);

/** @param {string} flag @param {RegExp} [value] */
function flagProblem(flag, value) {
  const at = args.indexOf(flag);
  if (at === -1) return `missing ${flag}`;
  const next = args[at + 1];
  if (value !== undefined && (next === undefined || !value.test(next))) return `bad ${flag}`;
  return undefined;
}

function argsProblem() {
  if (recording === undefined) return 'no recording given';
  const checks = [
    flagProblem('-p', /^[^-]/),
    flagProblem('--output-format', /^stream-json$/),
    flagProblem('--verbose'),
    flagProblem('--model', /^[^-]/),
    flagProblem('--permission-mode', /^(default|acceptEdits|plan|dontAsk)$/),
    flagProblem('--max-turns', /^[1-9][0-9]*$/),
    flagProblem('--max-budget-usd', /^[0-9]+\.[0-9]{2}$/),
    flagProblem('--restricted'),
    flagProblem('--settings', /^\{.*"PreToolUse"/),
    flagProblem('--strict-mcp-config'),
    flagProblem('--tools', /^Read,Grep,Glob,Edit,Write$/),
    flagProblem('--disallowedTools', /^[A-Z]/),
    ['Bash', 'PowerShell', 'Monitor', 'Edit(./.factory/**)'].every((rule) => args.includes(rule))
      ? undefined
      : 'the fixed deny rules are missing',
  ];
  const banned = [
    '--bare',
    '--setting-sources',
    'bypassPermissions',
    '--dangerously-skip-permissions',
  ];
  const leaked = Object.keys(process.env).filter((n) =>
    BILLING.some((r) => r.test(n.toUpperCase())),
  );
  return (
    checks.find((c) => c !== undefined) ??
    (banned.some((b) => args.includes(b)) ? 'a banned flag was passed' : undefined) ??
    (leaked.length > 0 ? `billing variables reached claude: ${leaked.join(', ')}` : undefined)
  );
}

/** @param {string} text @param {boolean} last */
async function print(text, last) {
  const half = Math.floor(text.length / 2);
  process.stdout.write(text.slice(0, half));
  await sleep(1);
  process.stdout.write(last ? text.slice(half) : `${text.slice(half)}\n`);
}

async function main() {
  const problem = argsProblem();
  if (problem !== undefined) {
    process.stderr.write(`fake-claude: ${problem}\n`);
    return 2;
  }
  const lines = readFileSync(String(recording), 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '');
  let isError = false;
  for (const [index, line] of lines.entries()) {
    /** @type {{ type?: string, ms?: number, code?: number, is_error?: boolean }} */
    const message = JSON.parse(line);
    if (message.type === 'fake_pause') await sleep(message.ms ?? 0);
    else if (message.type === 'fake_exit') return message.code ?? 1;
    else if (message.type === 'fake_grandchild') {
      spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit' }).unref();
    } else {
      if (message.type === 'result') isError = message.is_error === true;
      await print(line, index === lines.length - 1);
    }
  }
  return isError ? 1 : 0;
}

process.exitCode = await main();
