// The PreToolUse hook every stage run carries (ADR-0041). Claude Code starts it with an
// absolute Node path, this file's absolute path and `--worktree <folder>`, all outside
// the worktree. It runs on every start (no `import.meta.main`) and denies by default:
// only a decision that allows the call ends with exit 0.
import { readFileSync } from 'node:fs';

let outcome = { code: 2, stderr: 'blocked by the XYPE stage guard: it could not run\n' };
try {
  const policy = await import('./stage-guard-policy.mjs');
  outcome = policy.hook(readFileSync(0, 'utf8'), policy.placeFrom(process.argv.slice(2)));
} catch {
  // Keep the denial: a guard that cannot read or decide must not let the call through.
}
process.stderr.write(outcome.stderr);
process.exitCode = outcome.code;
