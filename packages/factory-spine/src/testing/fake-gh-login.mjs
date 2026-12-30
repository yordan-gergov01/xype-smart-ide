// A stand-in for `gh auth status` and `gh auth login`, as gh 2.93 behaves without a terminal:
// it prints the code and GitHub's page on its error output and waits. The first argument says
// what the person does there. It never touches the network.
const [person, ...args] = process.argv.slice(2);

if (process.env.GH_HOST !== undefined || process.env.GH_PROMPT_DISABLED === undefined) {
  process.exit(9);
}
if (args[1] === 'status') process.exit(person === 'in' ? 0 : 1);
if (!args.includes('--web') || !args.includes('--skip-ssh-key')) process.exit(8);
process.stderr.write('\n! First copy your one-time ');
setTimeout(() => {
  process.stderr.write(
    'code: ABCD-1234\nOpen this URL to continue in your web browser: https://github.com/login/device\n',
  );
  if (person === 'waits') setInterval(() => undefined, 1000);
  else setTimeout(() => process.exit(person === 'accepts' ? 0 : 1), 50);
}, 50);
