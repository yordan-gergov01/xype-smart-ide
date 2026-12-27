# 0049 — Design tokens: one JSON from xype.io, themes generated over upstream's

- Status: Accepted (the owner, 2026-12-22)
- Date: 2026-12-22
- Deciders: project owner
- Brief reference: §8.1, §8.2

## Context and problem statement

The IDE, its installer and the dashboard need one look. The brief takes the brand from xype.io's real CSS and forbids invented colours. The site has only a dark theme and about a dozen colours; an IDE theme has about 300 colour keys, and a light theme is needed too.

## Decision drivers

- One place for the values, no design tool or generator to maintain.
- No invented brand colour; text stays readable.
- The look and the Factory panel change apart.

## Considered options

1. **A small package with the values; themes generated from it, based on upstream's 2026 themes.**
2. Hand-written theme files with every key.
3. A token toolchain such as Style Dictionary.

## Decision outcome

Chosen option: **1**.

- `packages/design-tokens` holds the values, with the place on the site each comes from. It has no runtime dependencies.
- `clients/xype-home`, a second built-in extension, generates **XYPE Dark** and **XYPE Light**: structural and accent colours are tokens; syntax colours are upstream's (MIT).
- The light theme uses the site's own values in other roles: white, its greys, and the darker brand green for accents, because the lighter green is too weak on white.
- The same extension holds the home page (start actions, unfinished factory jobs and recent projects) and the default settings an extension may set.
- The home page shows jobs of projects that are not open, so their files are read without a click. Therefore `xype-ai` reads only a project it ran in before (it runs only in trusted workspaces, and keeps the last 50 in the IDE's own state), only on a drive path, with bounded lists and titles. Nothing of it reaches the hub or a log. Accepted, because the person trusted the project: a link at or above its folder is followed, all of its job files are read though the answer is short, and trust withdrawn later is not noticed until the project falls out of the 50.
- The icon is the X of the site's logo on the site's background colour; the site has no separate icon.

### Consequences

- Good: a changed colour is one line; the dashboard uses the same package.
- Good: new colour keys of an upstream release get upstream's value instead of a hole.
- Bad: the themes work only where upstream's `theme-defaults` extension sits next to `xype-home`, so not in a stock VS Code development host.

### Confirmation

Tests check that the themes contain only token colours and that text pairs meet WCAG AA in both themes.

## Pros and cons of the options

### Generated over upstream's themes

- Good: about 100 keys to own instead of 300.
- Bad: depends on the names of upstream's theme files; the pin keeps them stable between updates.

### Hand-written files

- Bad: 600 values to keep in step with the tokens.

### A token toolchain

- Bad: a dependency and a configuration for two dozen values.

## More information

ADR-0046 (dashboard), ADR-0048 (fork), [design-tokens](../../packages/design-tokens/README.md).
