// The home page's HTML. It loads nothing from the network: the content security policy
// allows only this page's own style, script and the mark.

import { cssVariables } from '@xype/design-tokens';

import { ACTIONS } from './actions.ts';
import { escapeHtml } from './html.ts';
import type { RecentProject } from './recent.ts';

export interface PageOptions {
  readonly nonce: string;
  readonly cspSource: string;
  readonly markUri: string;
  readonly projects: readonly RecentProject[];
}

export function homePage(options: PageOptions): string {
  const { nonce, cspSource, markUri, projects } = options;
  const policy = `default-src 'none'; img-src ${cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy)}">
<title>Home</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<main>
<header><img src="${escapeHtml(markUri)}" alt=""><h1>XYPE IDE</h1></header>
<section aria-labelledby="start"><h2 id="start">Start</h2><ul class="actions">
${ACTIONS.map(({ id, label }) => `<li><button data-action="${id}">${label}</button></li>`).join('\n')}
</ul></section>
<section id="claude" aria-labelledby="claude-title" hidden></section>
<section id="jobs" aria-labelledby="jobs-title" hidden></section>
<section aria-labelledby="projects"><h2 id="projects">Projects</h2>${projectList(projects)}</section>
</main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}

function projectList(projects: readonly RecentProject[]): string {
  if (projects.length === 0) return '<p>Projects you open appear here.</p>';
  const items = projects.map(
    ({ name, location }, index) =>
      `<li><button data-project="${String(index)}"><strong>${escapeHtml(name)}</strong> ` +
      `<span>${escapeHtml(location)}</span></button></li>`,
  );
  return `<ul class="rows">\n${items.join('\n')}\n</ul>`;
}

/** A hidden page is unloaded, so nothing is read while nobody looks. */
const REFRESH_MS = 10_000;
/** `xype-ai` answers from memory; the person who has just signed in should see it. */
const SIGN_IN_MS = 2000;

const SCRIPT = `
const api = acquireVsCodeApi();
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const { action, project, job, ask } = button.dataset;
  if (ask !== undefined) api.postMessage({ ask });
  else if (job !== undefined) api.postMessage({ job });
  else api.postMessage(project === undefined ? { action } : { project: Number(project) });
});
// The host answers with the inside of a section. It is drawn again only when it changed. The
// focus stays on the same job, or the first when that is gone; it is never taken from
// another part of the IDE.
const shown = {};
const draw = (name, html) => {
  if (typeof html !== 'string' || html === (shown[name] ?? '')) return;
  const section = document.getElementById(name);
  const active = document.activeElement;
  const focused = document.hasFocus() && section.contains(active) ? active.dataset : undefined;
  shown[name] = html;
  section.innerHTML = html;
  section.hidden = html === '';
  if (focused === undefined) return;
  const buttons = [...section.querySelectorAll('button')];
  const same = buttons.find((button) => button.dataset.job === focused.job);
  (same ?? buttons[0] ?? document.querySelector('button')).focus();
};
addEventListener('message', ({ data }) => {
  draw('claude', data.claude);
  draw('jobs', data.jobs);
});
const keepAsking = (ask, every) => {
  api.postMessage({ ask });
  setInterval(() => api.postMessage({ ask }), every);
};
keepAsking('sign-in', ${String(SIGN_IN_MS)});
keepAsking('jobs', ${String(REFRESH_MS)});
document.querySelector('button').focus();
`;

const STYLE = `
body.vscode-dark { ${cssVariables('dark')} }
body.vscode-light { ${cssVariables('light')} }
body.vscode-high-contrast {
  --xype-background: var(--vscode-editor-background);
  --xype-foreground: var(--vscode-foreground);
  --xype-muted: var(--vscode-foreground);
  --xype-border: var(--vscode-contrastBorder);
  --xype-raised: var(--vscode-editor-background);
  --xype-primary: var(--vscode-focusBorder);
  --xype-link: var(--vscode-textLink-foreground);
}
body {
  background: var(--xype-background);
  color: var(--xype-foreground);
  font-family: var(--xype-font-sans, sans-serif);
  font-size: 14px;
  padding: 0;
}
main { max-width: 720px; margin: 0 auto; padding: 10vh 24px 48px; }
header { display: flex; align-items: center; gap: 16px; margin-bottom: 40px; }
header img { width: 48px; height: 48px; }
h1 { font-size: 28px; font-weight: 600; margin: 0; }
h2 { font-size: 13px; font-weight: 600; color: var(--xype-muted); margin: 0 0 12px; }
section { margin-bottom: 36px; }
ul { list-style: none; margin: 0; padding: 0; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
button {
  background: none;
  border: 1px solid var(--xype-border);
  color: inherit;
  cursor: pointer;
  font: inherit;
  padding: 8px 14px;
  text-align: left;
}
button:hover { background: var(--xype-raised); }
button:focus-visible { outline: 2px solid var(--xype-primary); outline-offset: 1px; }
.rows button { overflow-wrap: anywhere; border-width: 0 0 1px; padding: 10px 8px; width: 100%; }
.rows strong { font-weight: 500; }
.rows span, p { color: var(--xype-muted); }
#claude p { margin: 0 0 8px; }
#claude strong { color: var(--xype-foreground); font-weight: 500; }
`;
