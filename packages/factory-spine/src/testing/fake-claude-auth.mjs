// A stand-in for `claude auth status`, run as `node fake-claude-auth.mjs <method> auth status`.
// `<method>` is `claude.ai`, `api_key`, `none` (signed out), `garbage` (not JSON) or
// `crash` (exit 3). `SAMPLE_EMAIL` is another address as JSON. It prints fields the spine
// must ignore, refuses billing variables,
// and never touches the network.
const BILLING = [/^ANTHROPIC_/, /^CLAUDE_CODE_USE_/, /^AWS_BEARER_TOKEN_BEDROCK$/];

const [method, ...args] = process.argv.slice(2);

function main() {
  if (args.join(' ') !== 'auth status') return 2;
  if (Object.keys(process.env).some((n) => BILLING.some((r) => r.test(n.toUpperCase())))) return 2;
  if (method === 'crash') return 3;
  if (method === 'garbage') {
    process.stdout.write('not json\n');
    return 0;
  }
  const loggedIn = method !== 'none';
  if (method === 'api_key') return print({ loggedIn, authMethod: method, orgName: 'Sample' });
  const email = JSON.parse(process.env.SAMPLE_EMAIL ?? '"sample@example.invalid"');
  return print({ loggedIn, authMethod: method, email, orgName: 'Sample' });
}

/** @param {{ loggedIn: boolean, [field: string]: unknown }} status */
function print(status) {
  process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  return status.loggedIn ? 0 : 1;
}

process.exitCode = main();
