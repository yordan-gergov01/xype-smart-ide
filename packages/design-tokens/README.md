# design-tokens

XYPE's brand tokens: colours, fonts and the mark. Used by the IDE's themes, the home page, the installer's images (`fork/`) and the dashboard (ADR-0046, ADR-0049).

| File | What |
|---|---|
| `src/tokens.json` | The values, for the dark and the light theme |
| `src/index.ts` | `colors`, `fonts`, `cssVariables(theme)` |
| `assets/mark.png` | The X of the logo, on a transparent background |

## Where the values come from

Read on 2026-12-22 from the CSS and scripts xype.io serves. Never add a colour that is not there (brief §8.1); if the site changes, read it again and update this table.

| Token | Dark | Light | On the site |
|---|---|---|---|
| `background` | `#080808` | `#ffffff` | `--background`; white |
| `surface` | `#0c0c0c` | `#ffffff` | `--card`; white |
| `raised` | `#111111` | `#e8e8e8` | `--muted`; `--foreground` |
| `border` | `#1f1f1f` | `#e8e8e8` | `--input`; `--foreground` |
| `foreground` | `#e8e8e8` | `#080808` | `--foreground`; `--background` |
| `muted` | `#9a9a9a` | `#555555` | text greys |
| `faint` | `#777777` | `#777777` | text grey |
| `primary`, `link` | `#5a9e72` | `#2e5c40` | the brand green; `--secondary` |
| `onPrimary` | `#080808` | `#ffffff` | `--primary-foreground`; white |
| `warning` | `#e0a035` | `#e0a035` | the amber label |
| `danger` | `#ef4444` | `#c0392b` | `--destructive`; the red label |

The site has only a dark theme. The light one uses the same values in other roles; the darker green keeps text at WCAG AA (tested).

`mark.png` is the X cut out of the site's `xype_logo.png`, with the black background turned into transparency.
