# 0048 — Code-OSS fork: a pinned release, small patches, Open VSX, no Copilot

- Status: Accepted (the owner, 2026-12-22)
- Date: 2026-12-22
- Deciders: project owner
- Brief reference: §2.7, §8.1–§8.3

## Context and problem statement

XYPE IDE is a standalone IDE on Code-OSS (brief §2.7). The build is heavy (plan, risk R7), upstream releases every week, parts of what upstream's build packs may not be shipped by others, and the repository must stay reviewable. We need a way to build, brand and update the fork without owning a copy of it.

## Decision drivers

- Everything we change is small and visible in this repository.
- What we ship is allowed by its licences: the repository and its build artifacts are public.
- The build runs on GitHub's free runners; the development machine (8 GB, no Visual Studio) cannot run it.
- No telemetry, and as few connections by default as possible.

## Considered options

1. **Fetch a pinned upstream commit at build time, apply our own small patches and overlay.**
2. Build on VSCodium: use its scripts and about 40 patches as they are.
3. Keep a fork repository of microsoft/vscode with our commits, rebased on each release.

## Decision outcome

Chosen option: **1**.

- **Pin.** `fork/upstream.json` names the tag and the commit; the scripts fetch the commit, so a moved tag changes nothing. Upstream sources are never committed.
- **Version 1.143.1**, not the newest (1.151.1 on this date). It is the last release VSCodium has shipped, built on the same free `windows-2022` runners, so its toolchain is proven there. Later releases moved from npm to pnpm. The cost is Electron and Chromium two months behind; moving the pin is the first follow-up.
- **Changes** are five patches (`fork/patches/`, each starts with its reason), one overlay for `product.json`, and images drawn from the design tokens. An overlay key or a patch that no longer fits stops the build.
- **Gallery.** Open VSX. Microsoft's marketplace allows only Microsoft's products; the overlay check refuses it.
- **Telemetry.** The core sends telemetry only if `product.json` has `enableTelemetry`, which Code-OSS does not set; the overlay check refuses it. The settings for telemetry and crash reports, which extensions read, are off by default.
- **No Copilot.** `@vscode/copilot-api` may not be combined with other applications, and the IDE is a layer over the user's own Claude Code. The Copilot extension, its SDK and that module are left out, the agent host that needs them never starts, upstream's built-in AI features are off by default, and `fork/scripts/package-check.mjs` stops a package that contains any of them.
- **Built-in extensions.** `fork/extensions.json` lists them; each is copied as its manifest's `files` says.
- **Extension signatures are not checked.** The checker (`@vscode/vsce-sign`) is a closed Microsoft module that Code-OSS does not contain, and without it a signed extension cannot be installed at all. `extensions.verifySignature` is therefore off, also where the shared process and the command line read it. What is left is TLS to Open VSX and the Eclipse Foundation's list of malicious extensions, which is best effort: if it cannot be read, nothing is blocked. So that a hijacked publisher cannot push code without a click, extensions do not update by themselves (`extensions.autoUpdate` off).
- **Activity bar.** An extension cannot choose its place there or hide another icon, so a patch puts the Factory first and lets a new profile start without the icon of Run and Debug. It stays in the View menu and on Ctrl+Shift+D, and shows its icon while it is open. Extensions keeps its icon: they do not update by themselves, and its badge is what tells of an update. What the user moves or pins wins; a profile from an earlier version keeps its order.
- **Updates** of the IDE are manual: a new installer over the old one. An update service needs releases first (brief §7.6).
- **Unsigned installer.** There is no code-signing certificate, so Windows SmartScreen warns on the first run. The workflow prints the SHA-256 to compare.
- **Version number.** The IDE keeps upstream's version, because extensions check it.

### Consequences

- Good: a reviewer sees all of our changes in a few files; an update is a change of the pin.
- Good: the closed parts we found are not shipped. The check knows them by name, so each upstream update needs a look for new ones (runbook).
- Bad: each build fetches and compiles everything, about 20 minutes on a free runner.
- Bad: some texts inside the IDE still say "VS Code".
- Bad: until signatures can be checked, a compromised gallery could serve a changed extension on an install or update the user starts.
- Bad: without an update service nobody is told about a Chromium or Electron security fix; the owner installs new builds by hand.

### Confirmation

The workflow `ide-installer` builds the installer, installs it on a fresh runner, starts it and checks that both XYPE extensions are active. `fork/scripts/fork.test.mjs` tests the overlay, bundling and package checks in every CI run.

## Pros and cons of the options

### Our own patches on a pinned commit

- Good: only what we need, each with a reason.
- Bad: we find build problems of new releases ourselves.

### VSCodium's scripts and patches

- Good: proven, maintained by others.
- Bad: about 15,000 lines of patches we would have to review and trust, most for platforms and features we do not ship; its releases decide ours.

### A fork repository

- Good: ordinary git tools.
- Bad: a second, very large repository; our changes disappear among upstream's; a rebase every week.

## More information

ADR-0049 (themes and home), [runbook](../runbooks/ide-build.md), [fork/README.md](../../fork/README.md). VSCodium's build informed the list of parts to leave out.
