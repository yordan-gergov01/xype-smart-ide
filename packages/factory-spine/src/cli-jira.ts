import { join } from 'node:path';

import { JIRA, JOBS } from 'xype-config';

import { needsPerson } from '#spine/cli-agent.ts';
import type { FactoryCommand, FactoryWiring } from '#spine/cli-run.ts';
import { refuseHeld } from '#spine/cut-off-steps.ts';
import { ConfigInvalidError, FactoryError, InboundSourceError } from '#spine/errors.ts';
import {
  isJiraProject,
  isJiraSite,
  parseFactoryConfig,
  type JiraPlace,
} from '#spine/factory-config.ts';
import { isRecord } from '#spine/fields.ts';
import { readIfAny, replaceFile } from '#spine/fs-paths.ts';
import type { TicketSource } from '#spine/inbound.ts';
import type { JiraAccount } from '#spine/jira-api.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { digestOf } from '#spine/owner-decisions.ts';
import { printable } from '#spine/printable.ts';
import { checkedAccount, type TestAccountStore } from '#spine/test-account.ts';

/** What the commands need to work with Jira; only a composition root builds it. */
export interface JiraAccess {
  /** The person's sign-ins, one per site, for all their projects on this machine. */
  readonly accounts: TestAccountStore;
  open(place: JiraPlace, account: JiraAccount): TicketSource;
}

const configFile = (root: string): string => join(root, '.factory', 'config.json');

async function configText(root: string): Promise<string> {
  const text = await readIfAny(configFile(root));
  if (text === undefined) throw new FactoryError('the project is not set up yet: run setup first');
  return text;
}

/** The Jira project this project names; undefined without one, or before setup. */
export async function projectJira(root: string): Promise<JiraPlace | undefined> {
  const text = await readIfAny(configFile(root));
  return text === undefined ? undefined : parseFactoryConfig(text).jira;
}

/** The site's own name, as the store files it. */
const folderOf = ({ site }: Pick<JiraPlace, 'site'>): string => new URL(site).hostname;

/** The account saved for exactly this site: a changed address in the settings finds none. */
async function savedAccount(
  { accounts }: JiraAccess,
  place: JiraPlace,
): Promise<JiraAccount | undefined> {
  const saved = await accounts.read(folderOf(place), digestOf(place.site));
  return saved === undefined ? undefined : { email: saved.name, token: saved.password };
}

function accessOf({ jira }: FactoryWiring): JiraAccess {
  if (jira === undefined) throw new FactoryError('Jira cannot be used here');
  return jira;
}

/** What an earlier step changed could be the program that handles the token. */
async function refuseChanged({ spine, root }: FactoryCommand): Promise<void> {
  const [folder, jobs] = [new JobFolder(root), await spine.list()];
  for (const id of ['', ...jobs.map((job) => job.id)]) await refuseHeld(folder, id, jobs);
}

/** The project's Jira as this person sees it; InboundSourceError says what is missing. */
export async function jiraTickets(command: FactoryCommand): Promise<TicketSource> {
  const access = accessOf(command.wiring);
  const place = await projectJira(command.root);
  if (place === undefined) {
    throw new InboundSourceError('this project uses no Jira yet: connect it first (connect-jira)');
  }
  await refuseChanged(command);
  const account = await savedAccount(access, place);
  if (account === undefined) {
    throw new InboundSourceError(`you are not signed in to ${place.site}: connect Jira first`);
  }
  return access.open(place, account);
}

/** `tickets`: what waits in Jira, the most important first; what has a job is left out. */
async function list(command: FactoryCommand): Promise<number> {
  const { spine, wiring, out } = command;
  const source = await jiraTickets(command);
  const known = new Set((await spine.list()).map((job) => String(job.issue)));
  const fresh = (await source.tickets(wiring.signal)).filter(({ ref }) => !known.has(ref));
  for (const { ref, title, priority = '-' } of fresh) {
    const line = [ref, priority, title].map((part) => part.replace(/\s+/g, ' ').trim());
    out(printable(line.join('\t')));
  }
  if (fresh.length === 0) out(`No open ticket with the label ${JOBS.label} waits.`);
  return 0;
}

const keep = (value: string | undefined): string =>
  value === undefined ? '' : ` (empty keeps ${value})`;

/** A site as people type it, with or without `https://`. */
async function askSite({ wiring }: FactoryCommand, now: string | undefined): Promise<string> {
  const question = `Address of your Jira, like https://acme.atlassian.net${keep(now)}: `;
  const typed = (await wiring.line(question, false)).trim().toLowerCase().replace(/\/+$/, '');
  const site = typed === '' ? now : /^https?:/.test(typed) ? typed : `https://${typed}`;
  if (isJiraSite(site)) return site;
  throw new FactoryError(
    'that is no address of a Jira Cloud site: it looks like https://acme.atlassian.net',
  );
}

/** The address and the project, as typed; an empty answer keeps what the project has. */
async function askPlace(command: FactoryCommand, now: JiraPlace | undefined): Promise<JiraPlace> {
  const site = await askSite(command, now?.site);
  const question = `Key of the Jira project, the ABC of ABC-12${keep(now?.project)}: `;
  const typed = (await command.wiring.line(question, false)).trim().toUpperCase();
  const project = typed === '' ? now?.project : typed;
  if (isJiraProject(project)) return { site, project };
  throw new FactoryError('that is no key of a Jira project: it looks like ABC');
}

async function askAccount({ wiring, out }: FactoryCommand, place: JiraPlace): Promise<JiraAccount> {
  [
    `Sign in to ${place.site} with your own Atlassian account, a private or a work one.`,
    `1. Open ${JIRA.tokenPage} and sign in there as you always do.`,
    '2. Choose "Create API token with scopes", the app Jira, and only the scope read:jira-work.',
    '3. Copy the token. It is no password; it ends on the day you choose, a year at most.',
    'The factory only reads with it. It is kept in the Windows Credential Manager on this',
    "machine, for all your projects at this address. Programs you run, the project's own code",
    'among them, could read it there. A company can forbid such tokens: then ask your Jira admin.',
  ].forEach((line) => {
    out(line);
  });
  const email = (await wiring.line('E-mail address of your Atlassian account: ', false)).trim();
  const token = (await wiring.line('API token (it does not show): ', true)).trim();
  if (email === '' || token === '') {
    throw new FactoryError('type both your e-mail address and the token');
  }
  return { email, token };
}

/** Changes only the block `jira`; the rest of the file stays as it is. */
async function savePlace(root: string, place: JiraPlace): Promise<void> {
  const text = await configText(root);
  const config: unknown = JSON.parse(text);
  if (!isRecord(config)) throw new ConfigInvalidError('it is no object');
  const next = `${JSON.stringify({ ...config, jira: place }, null, 2)}\n`;
  parseFactoryConfig(next);
  await replaceFile(configFile(root), next);
}

/** A token without scopes can do whatever its person can. */
async function agreesToFullToken({ wiring, out }: FactoryCommand): Promise<boolean> {
  out('This token has no scopes: whoever gets it can change in Jira all that you can.');
  out('The factory only reads, but a token with only the scope read:jira-work is safer.');
  if (await wiring.confirm('Use this token all the same? [y/N] ')) return true;
  out('Nothing was saved.');
  return false;
}

/** `connect-jira`: the person's own sign-in, and the Jira project this project works for. */
async function connect(command: FactoryCommand): Promise<number> {
  const { root, wiring, out } = command;
  needsPerson(command, 'connect-jira');
  const access = accessOf(wiring);
  await refuseChanged(command);
  const { jira: now } = parseFactoryConfig(await configText(root));
  const place = await askPlace(command, now);
  const saved = await savedAccount(access, place);
  const again =
    saved !== undefined &&
    (await wiring.confirm(`You are signed in there as ${printable(saved.email)}. Keep it? [y/N] `));
  const account = again ? saved : await askAccount(command, place);
  const purpose = digestOf(place.site);
  const kept = checkedAccount({ name: account.email, password: account.token, purpose });
  const { limited } = await access.open(place, account).check(wiring.signal);
  if (!limited && !again && !(await agreesToFullToken(command))) return 0;
  if (!again) await access.accounts.write(folderOf(place), kept);
  out(`Connected: ${place.project} at ${place.site}.`);
  if (now?.site !== place.site || now.project !== place.project) {
    await savePlace(root, place);
    out('Commit .factory/config.json: it names the address and the project, never your sign-in.');
    out('Whoever can read the repository then sees them.');
  }
  out(`Give a ticket the label ${JOBS.label}; you read its text before a job starts from it.`);
  out('What agents make of a ticket, the approved spec too, goes into the pull request: whoever');
  out('can read the repository can read it.');
  return 0;
}

/** The settings may be broken: a sign-in can be deleted all the same. */
async function knownSite(root: string): Promise<string | undefined> {
  try {
    return (await projectJira(root))?.site;
  } catch (error) {
    if (error instanceof ConfigInvalidError) return undefined;
    throw error;
  }
}

/** `disconnect-jira`: deletes the person's sign-in to a site from this machine. */
async function disconnect(command: FactoryCommand): Promise<number> {
  needsPerson(command, 'disconnect-jira');
  // Asked, since the project may name another site by now, or none.
  const site = await askSite(command, await knownSite(command.root));
  const gone = await accessOf(command.wiring).accounts.remove(folderOf({ site }));
  command.out(
    gone
      ? `Your sign-in to ${site} is deleted from this machine, for all your projects there. The ` +
          `token itself stays valid until you revoke it at ${JIRA.tokenPage}.`
      : 'None was saved.',
  );
  return 0;
}

/** The commands about Jira, none with an argument. */
export const JIRA_COMMANDS: ReadonlyMap<string, (command: FactoryCommand) => Promise<number>> =
  new Map([
    ['tickets', list],
    ['connect-jira', connect],
    ['disconnect-jira', disconnect],
  ]);
