import { assertSubscription } from '#spine/claude-auth.ts';
import {
  claudeOf,
  orchestratorFor,
  planLine,
  signInWords,
  type FactoryCommand,
} from '#spine/cli-run.ts';
import { parsePull, PULL_FILE } from '#spine/code-host.ts';
import { refuseHeld } from '#spine/cut-off-steps.ts';
import { ConfigInvalidError, FactoryError } from '#spine/errors.ts';
import { parseFactoryConfig, previewAddress } from '#spine/factory-config.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { previewText } from '#spine/preview-check.ts';
import { checkedAccount, purposeOf, signInFor } from '#spine/test-account.ts';
import { Worktrees } from '#spine/worktrees.ts';

function needsPerson({ interactive }: FactoryCommand, name: string): void {
  if (!interactive) throw new FactoryError(`${name} needs a person at an interactive terminal`);
}

/** `check-preview <id>`: the checks before the merge. The job stays where it is. */
async function checkPreview(command: FactoryCommand, id = ''): Promise<number> {
  const { spine, root, wiring, out } = command;
  needsPerson(command, 'check-preview');
  const { stage, status } = await spine.get(id);
  if (stage !== 'merge' || status !== 'waiting-human') {
    throw new FactoryError(`${id} has no pull request that waits`);
  }
  const claude = claudeOf(wiring);
  assertSubscription(await claude.auth.status(wiring.signal));
  const orchestrator = await orchestratorFor(command, claude.runner, await wiring.host(root));
  const { verify } = (await orchestrator.preview(id)).config;
  if (verify?.preview === undefined) {
    throw new ConfigInvalidError('verify.preview names no address for pull requests');
  }
  if (verify.signIn !== undefined) {
    const { key: project } = await Worktrees.open(root, wiring.xypeHome);
    await signInFor(wiring.accounts, project, verify);
  }
  const { number, head, url } = parsePull((await new JobFolder(root).read(id, PULL_FILE)) ?? '');
  const address = previewAddress(verify.preview, number);
  out(`${id} waits for its merge. The verifier writes checks on your Claude plan, and a browser`);
  out(`runs them where ${url} is deployed:`);
  out(planLine('verify', verify));
  out(`  browser opens only ${address}, ${signInWords(verify)}, and clicks and types there`);
  out(`  commit  ${head}, which ${verify.preview.version} there must show`);
  out('  public  the status factory/preview on that commit: how many criteria passed');
  if (!(await wiring.confirm(`Check ${id} before the merge? [y/N] `))) {
    out('Nothing ran.');
    return 0;
  }
  const record = await orchestrator.checkPreview(id, wiring.signal);
  if (record === undefined) {
    out(`${id}: the check failed for the reason above; the job still waits for its merge`);
    return 1;
  }
  out(previewText(record, head));
  out(`${id}: .factory/jobs/${id}/preview.md shows every check; the merge is yours to decide`);
  return 0;
}

/** The settings an account is for: the committed ones, and those open jobs started with. */
async function accountPlaces(command: FactoryCommand, trees: Worktrees): Promise<Place[]> {
  const folder = new JobFolder(command.root);
  const committed = await trees.readAtBase(await trees.projectHead(), '.factory/config.json');
  const texts = [committed];
  for (const { id, status } of await command.spine.list()) {
    if (status !== 'done' && status !== 'rejected') {
      texts.push(await folder.read(id, 'base/config.json'));
    }
  }
  const places = new Map<string, Place>();
  for (const text of texts) {
    const verify = text === undefined ? undefined : parseFactoryConfig(text).verify;
    if (verify?.signIn === undefined) continue;
    const { path } = verify.signIn;
    const addresses = [verify.address, verify.preview?.address].filter((at) => at !== undefined);
    const purpose = purposeOf(verify);
    places.set(purpose, { purpose, pages: addresses.map((at) => `${at}${path}`) });
  }
  return [...places.values()];
}

interface Place {
  readonly purpose: string;
  /** The sign-in pages, for the person. */
  readonly pages: readonly string[];
}

/** `save-test-account`: from the person's keyboard to the system's own store. */
async function save(command: FactoryCommand): Promise<number> {
  const { spine, root, wiring, out } = command;
  needsPerson(command, 'save-test-account');
  const folder = new JobFolder(root);
  const jobs = await spine.list();
  // Whatever an earlier step changed could be the program that takes the password, or a
  // job's settings that say where it goes.
  for (const id of ['', ...jobs.map((job) => job.id)]) await refuseHeld(folder, id, jobs);
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const places = await accountPlaces(command, trees);
  if (places.length === 0) {
    throw new ConfigInvalidError('verify.sign_in names no sign-in page');
  }
  const pages = new Set(places.flatMap((place) => place.pages));
  [
    'The browser checks will sign in with this account at:',
    ...[...pages].map((page) => `  ${page}`),
    'Use an account made for tests, with a password you use nowhere else and no real data.',
    'It is kept in the Windows Credential Manager on this machine. Programs you run, the',
    "project's own code among them, could read it there, and the deployment under test gets it.",
  ].forEach((line) => {
    out(line);
  });
  const name = (await wiring.line('Name of the test account: ', false)).trim();
  const password = await wiring.line('Password (it does not show): ', true);
  for (const { purpose } of places) {
    await wiring.accounts.write(trees.key, checkedAccount({ name, password, purpose }));
  }
  out('Saved. After a change of these addresses or of the sign-in page, save it again.');
  return 0;
}

async function forget(command: FactoryCommand): Promise<number> {
  needsPerson(command, 'forget-test-account');
  const { key: project } = await Worktrees.open(command.root, command.wiring.xypeHome);
  const gone = await command.wiring.accounts.remove(project);
  command.out(gone ? 'The test account is deleted from this machine.' : 'None was saved.');
  return 0;
}

type Run = (command: FactoryCommand, arg: string | undefined) => Promise<number>;

const COMMANDS: ReadonlyMap<string, Run> = new Map<string, Run>([
  ['check-preview', checkPreview],
  ['save-test-account', save],
  ['forget-test-account', forget],
]);

export const ACCOUNT_COMMANDS: readonly string[] = ['save-test-account', 'forget-test-account'];

/** The commands of the checks before the merge; undefined for any other. */
export async function previewCommand(
  name: string,
  arg: string | undefined,
  command: FactoryCommand,
): Promise<number | undefined> {
  return COMMANDS.get(name)?.(command, arg);
}
