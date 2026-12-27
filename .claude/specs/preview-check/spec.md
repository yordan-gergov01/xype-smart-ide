# Spec: checks before the merge, with a test account (slice 7.3)

Implements ADR-0056 on top of the spec `verifier`.

## Config

Two optional blocks inside `verify`, read from the job's base commit:

```json
"preview": { "address": "https://pr-{number}.example.com", "version": "/version.txt" },
"sign_in": { "path": "/login", "user": "Email", "password": "Password", "button": "Sign in", "done": "Log out" }
```

- `address`: an origin; `{number}` at most once, in the host before its last two parts.
- `version`: a path whose page shows the 40 characters of the deployed commit and nothing else.
- `user`, `password`: labels of the two fields. `button`: the button's name. `done`: a text that stands on the page only after the sign-in.

## Commands

| Command | Does |
|---|---|
| `check-preview <id>` | Shows the address, the commit, the caps and what becomes public; asks; checks; records |
| `save-test-account` | Lists the sign-in pages of the committed config and of open jobs, asks for the name and password, stores them for each; refused while any job is held |
| `forget-test-account` | Deletes every entry of the project |

All need a person at a terminal, and the stage guard refuses them to agents.

## The check before the merge

1. The job is at `merge / waiting-human`, nothing holds it, and the pull request is open at the commit in `pull.json`.
2. The address answers, the version page shows that commit, and with `sign_in` the test account can sign in. Otherwise the command ends; nothing is recorded or paid for.
3. Kept checks for the same approved spec run first. The verifier writes checks when there are none, and corrects them only when a recorded result showed these very checks without proof and they still do not prove every criterion.
4. The version page and the pull request are looked at again. When either moved, nothing is recorded.
5. `preview.md` gets the report, `preview.json` the commit and the two numbers, the commit the status `factory/preview`.

The job's state never changes. `merge` prints the result above its question; the panel shows it, with the report, and offers *Check before merge* where the project has a preview.

## Sign-in

- A check with `"signedIn": true` starts signed in; without `sign_in` in the config such a check is refused.
- The program types nothing unless the main page has the configured origin and path, and the password field is one of type `password`. Anything else ends as the problem `sign-in`.
- The account goes from the store to the program's standard input. It is in no argument, variable, file, log or report.
- An entry saved for other addresses or another sign-in page counts as missing.
- An agent's step can neither fill nor compare a password field, also after the page shows what it holds: a field that was one stays one as long as the element, or its id, name or label, is the same, and so does the one with the configured label. A target with a role and a name is refused with `password` when the name of any element of that role could be made from such a field, whether the name fits or not. After the sign-in the first step starts from an empty page.
- A sign-in that fails in the middle of the checks is tried once more; when the account cannot sign in at all, the run ends without a result.

## Seams

- `TestAccountStore`: `read(project, purpose)`, `write(project, account)`, `remove(project)`. `WindowsAccountStore` and `MemoryAccountStore` pass `testing/account-store-contract.ts`.
- `CodeHost.reportPreview(sha, passed, description)`.
- `BrowserChecker.run` takes an optional `signIn`; `BrowserExplorer.visit` has none.

## Limits

See ADR-0056. Also: checks at a fixed staging address see whatever else is deployed there.

## Acceptance

1. A job that waits for its merge is checked in a real browser at a local preview, and `merge` says what came out.
2. Another version before or after the checks, or a pull request that moved, records nothing.
3. A spec that was sent back and approved anew gets new checks.
4. A result is shown as being about an earlier commit once the pull request has a new one.
5. The password is in no file, line, argument or status after a check with a sign-in.
6. A right and a wrong guess of what a password field holds end in the same way, through every kind of target.
7. A page at another path, or a field that is not a password field, gets nothing typed.
8. A config that names another address or sign-in page does not get the saved account.
