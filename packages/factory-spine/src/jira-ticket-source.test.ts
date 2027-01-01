import { JIRA } from 'xype-config';
import { describe, expect, it } from 'vitest';

import { InboundSourceError } from '#spine/errors.ts';
import type { InboundReport } from '#spine/inbound.ts';
import { JiraTicketSource } from '#spine/jira-ticket-source.ts';
import { FAKE_ACCOUNT, FAKE_SITE, FakeJira } from '#spine/testing/fake-jira.ts';
import { contractReports, inboundSourceContract } from '#spine/testing/inbound-source-contract.ts';
import { sampleIssue } from '#spine/testing/memory-issue-source.ts';

const live = (): AbortSignal => new AbortController().signal;
const ref = (n: number): string => `ABC-${String(n)}`;

/** A ticket as the adapter reports it. */
const ticket = (n: number, change: Partial<InboundReport> = {}): InboundReport =>
  sampleIssue(ref(n), { url: `${FAKE_SITE}/browse/${ref(n)}`, type: 'Bug', ...change });

const over = (jira: FakeJira, account = FAKE_ACCOUNT): JiraTicketSource =>
  new JiraTicketSource({
    place: { site: FAKE_SITE, project: 'ABC' },
    account,
    fetch: jira.fetch,
    wait: () => Promise.resolve(),
  });

inboundSourceContract('JiraTicketSource', ref, (broken) => {
  const jira = new FakeJira(contractReports(ref));
  jira.offline = broken;
  return over(jira);
});

describe('JiraTicketSource', () => {
  it('says when its list of reports was cut', async () => {
    const tickets = Array.from({ length: 101 }, (_, at) => ticket(at + 1, { labels: [] }));
    const cut = await over(new FakeJira(tickets)).unsorted(live());
    expect([cut.reports.length, cut.complete]).toEqual([100, false]);
    const whole = await over(new FakeJira(tickets.slice(1))).unsorted(live());
    expect(whole.complete).toBe(true);
  });

  it('lists the most important tickets first, then the oldest', async () => {
    const jira = new FakeJira([
      ticket(1, { priority: 'Low' }),
      ticket(2),
      ticket(3, { priority: 'Highest' }),
      ticket(4, { priority: 'Low' }),
    ]);
    expect(await over(jira).tickets(live())).toEqual([
      { ref: 'ABC-3', title: 'Sample issue ABC-3', priority: 'Highest' },
      { ref: 'ABC-2', title: 'Sample issue ABC-2' },
      { ref: 'ABC-1', title: 'Sample issue ABC-1', priority: 'Low' },
      { ref: 'ABC-4', title: 'Sample issue ABC-4', priority: 'Low' },
    ]);
  });

  it('goes on after the first page, up to a limit', async () => {
    const many = Array.from({ length: 620 }, (_, at) => ticket(at + 1));
    const refs = (await over(new FakeJira(many)).tickets(live())).map((each) => each.ref);
    expect([refs[0], refs[100], refs.length]).toEqual(['ABC-1', 'ABC-101', 500]);
  });

  it('gives a moved ticket its new name', async () => {
    const jira = new FakeJira([ticket(7)]);
    jira.moved.set('ABC-3', 'ABC-7');
    await expect(over(jira).read('ABC-3', live())).resolves.toMatchObject({ ref: 'ABC-7' });
  });

  it('reads a ticket with its type, its priority and what it repeats', async () => {
    const full = ticket(5, {
      remarks: [],
      remarksLeft: 0,
      attachments: ['plan.png'],
      type: 'Story',
      priority: 'High',
      duplicateOf: 'ABC-2',
      body: '',
    });
    await expect(over(new FakeJira([full])).read('ABC-5', live())).resolves.toEqual(full);
  });

  it.each(['scoped', 'classic'] as const)('works with a %s token', async (token) => {
    const jira = new FakeJira([ticket(1)], { token });
    const source = over(jira);
    await expect(source.check(live())).resolves.toEqual({ limited: token === 'scoped' });
    await expect(source.read('ABC-1', live())).resolves.toMatchObject({ ref: 'ABC-1' });
  });

  it('sends the sign-in to the site and the gateway only, and follows no redirect', async () => {
    const jira = new FakeJira([ticket(1)]);
    await over(jira).tickets(live());
    for (const { url, signed, init } of jira.calls) {
      expect([FAKE_SITE, JIRA.gateway]).toContain(new URL(url).origin);
      expect(init.redirect).toBe('error');
      expect(url).not.toContain(FAKE_ACCOUNT.token);
      if (url.endsWith('/_edge/tenant_info')) expect(signed).toBe(false);
    }
  });

  it('never vouches for an author', async () => {
    await expect(over(new FakeJira([ticket(1)])).mayStart()).resolves.toBe(false);
  });

  it.each(['XYZ-1', 'ABC-0', 'ABC-1/../2', 'ABC-1?fields=*all', 'ABCD-1', 'ABC-', '1'])(
    'never asks Jira for %j, which is no ticket of the project',
    async (name) => {
      const jira = new FakeJira([]);
      await expect(over(jira).read(name, live())).rejects.toThrow('only tickets of the Jira');
      expect(jira.calls).toEqual([]);
    },
  );
});

describe('a Jira that does not answer', () => {
  it.each([
    [401, 'may have expired'],
    [403, 'may not see it'],
    [404, 'no such project or ticket'],
    [429, 'asks to wait'],
    [500, 'answered with an error (500)'],
  ])('says what %i means, and nothing it was told', async (status, why) => {
    const jira = new FakeJira([ticket(1)]);
    const source = over(jira);
    await source.check(live());
    jira.refuses = () => new Response('Secret plan of the company', { status });
    const refused = source.read('ABC-1', live());
    await expect(refused).rejects.toBeInstanceOf(InboundSourceError);
    await expect(refused).rejects.toThrow(why);
    await expect(refused).rejects.not.toThrow(/Secret|sample-token|dev@/);
  });

  it.each([
    [404, 'no Jira Cloud at this address'],
    [429, 'asks to wait'],
    [503, 'answered with an error (503)'],
  ])('tells an address without a Jira from one that is busy (%i)', async (status, why) => {
    const jira = new FakeJira([]);
    jira.edge = () => new Response('', { status });
    await expect(over(jira).check(live())).rejects.toThrow(why);
    expect(jira.calls).toHaveLength(1);
  });

  it('refuses a wrong token without naming it', async () => {
    const wrong = { ...FAKE_ACCOUNT, token: 'wrong-token' };
    const refused = over(new FakeJira([]), wrong).check(live());
    await expect(refused).rejects.toThrow('refused the sign-in');
    await expect(refused).rejects.not.toThrow(/wrong-token/);
  });

  it('works again once the network is back', async () => {
    const jira = new FakeJira([ticket(1)]);
    const source = over(jira);
    jira.offline = true;
    await expect(source.check(live())).rejects.toThrow('cannot be reached');
    jira.offline = false;
    await expect(source.check(live())).resolves.toEqual({ limited: true });
  });

  it.each([
    ['no JSON', 'not json', 'unknown form'],
    ['another shape', '{"issues":[{"key":5}]}', 'unknown form'],
    ['a ticket of another project', '{"issues":[{"key":"XYZ-1","fields":{"summary":"x"}}]}', 'ABC'],
    ['too much', `"${'x'.repeat(JIRA.maxAnswer)}"`, 'too long'],
  ])('refuses %s', async (_name, body, why) => {
    const jira = new FakeJira([]);
    const source = over(jira);
    await source.check(live());
    jira.refuses = () => new Response(body, { status: 200 });
    await expect(source.tickets(live())).rejects.toBeInstanceOf(InboundSourceError);
    await expect(source.tickets(live())).rejects.toThrow(why);
  });
});
