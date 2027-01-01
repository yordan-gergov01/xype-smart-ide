# 0068 — Webhooks of Jira: a signed hint that a ticket changed, and nothing else of it

- Status: Proposed
- Date: 2027-01-01
- Deciders: project owner
- Brief reference: §2.8, §3.11, §5.1, §6
- Changes: ADR-0045 (the first webhook into the hub), ADR-0064 (a new trouble, `tracker`), ADR-0067 (when a ticket is read again)

## Context and problem statement

A person learns that a ticket changed only from a command about its job (ADR-0067). Jira Cloud can tell the hub by webhook as it happens (slice 3.3). Such a request comes from the open internet, carries the ticket's whole text and people's names, and can come twice, late or never. The hub keeps metadata only.

## Considered options

What a webhook is for:

1. **A hint: the hub keeps the ticket's key, and the spine reads the ticket itself with the person's sign-in.**
2. The change itself, kept until the spine fetches it.

What Jira sends:

1. **The body, checked and dropped.**
2. No body (*Exclude body*), with the key in the address.

Where the secret stands:

1. **Nowhere: derived from the hub's pepper and the webhook's id.**
2. In the database, encrypted or in clear.

## Decision outcome

Chosen: **1**, **1** and **1**. Spec: [Jira out](../../.claude/specs/jira-out/spec.md), part B.

- **Signed before anything else.** `POST /api/v1/webhooks/jira/{id}` works out the webhook's secret from its id and compares the HMAC-SHA-256 of the bytes as they came, in constant time. Only then is anything parsed, counted in Redis or asked of Postgres. An unknown webhook and a wrong signature get the same answer; so does a disabled one that tells of a ticket.
- **What is kept:** a digest of the delivery's id, the ticket's key, one of three words (`changed`, `closed`, `deleted`) and the time, for 30 days: each delivery and each question deletes what is older, of every webhook, and `disable-webhook` deletes what that one brought. The database refuses anything else by CHECK. No title, text, person or site, and no key in a log.
- **Once.** Jira gives a delivery the same id on every retry. It is unique per webhook in the database, so a repeat, even at the same moment, is answered 200 and stored once. Atlassian does not document the id's form; its SHA-256 has one form and lets no text in.
- **A hint only ever adds a look.** After a command, the spine asks the hub for the newest change of the tickets of its open jobs, those a person started on this machine in a project that is reported to the hub, and looks at those with a number it has not seen. The number is kept only after the look. Silence means nothing: a ticket is still read after each command about its job and by `jira-sync`, so a lost webhook loses no more than time. The spine waits 3 seconds at most and goes on without the hub.
- **An admin makes the webhook** in Jira and in the hub (`create-webhook`). Jira lets only its administrators do so, or apps with OAuth, which need a hosted hub first.
- **Limits.** 600 signed requests a minute per webhook; 20 a second per address at the edge, with room for a bulk edit; 128 KB per body. Jira tries again after a 429 or 503. A longer body is refused for good, and that hint is lost.
- **`tracker`** is a new word for a trouble: Jira gave no answer, or was busy, when a ticket should have followed its job.

Not chosen: keeping changes (option 2) would put titles, texts and names into the hub. Without a body, the key stands only in the address, which the signature does not cover: anyone who sees one request could name any ticket. A stored secret would be one more thing to protect; a dump of the database holds none of these.

### Consequences

- Good: a webhook that is forged, repeated or late does no harm; the worst a true one can cause is a needless look at that ticket.
- Good: nothing in the hub tells what a ticket is about.
- Bad: the id of a delivery is a header, which the signature does not cover. Whoever holds a whole signed request can send it again under other ids, cause more looks, add rows and use up that webhook's limit, so that true ones wait. Only TLS stands against that, and `disable-webhook` ends it; for a hint this is enough.
- Bad: a hub that lies can make each command look again at every open ticket it was asked about, within the 45 seconds of ADR-0067. It can name no other ticket and cause no writing.
- Bad: on a hub nobody uses any more, no delivery and no question comes, so the last rows stay.
- Bad: a secret cannot be changed by itself. `disable-webhook` and a new one replace it.
- Bad: a change of the pepper ends the secrets made under it once the previous pepper is removed. Jira does not repeat a 401, so the webhook falls silent; the runbook says to make a new one.
- Bad: two Jira sites of one team can have the same key. Each then causes a needless look at the other's ticket.
- Bad: `jira-sync` reports no `tracker`, since the person sees the error, and trying again would count it again.
- Bad: nothing reaches a hub that is not on a public https address (roadmap 6.5), so this is not tried with a real Jira.

### Confirmation

`test_webhooks_api.py` (each refusal, ten at once, a changed byte, a change of the pepper, what is kept and logged), `test_webhook_store.py` (Postgres: ten at once, CHECKs, deletion after 30 days), `test_edge.py`, `ticket-news.test.ts`, `cli-tickets.test.ts` (a hint is looked at once, also after Jira was out of reach; without the hub). The shapes are those of Atlassian's page on webhooks of 2027-01-01.
