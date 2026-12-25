// The page of one job. It loads nothing: the content security policy allows only this
// page's own style and script. Agents' and issues' text is shown line by line as text,
// every line of it, with hidden characters as codes; Markdown is never rendered, since it
// could hide or load something.

import { printable, STAGES, type JobDetails, type JobDocument } from 'factory-spine';

import { ACTIONS, actionsOf, offeredActions, WITH_TEXT, type ActionId } from './actions.ts';
import { stateOf } from './board.ts';
import { MAX_TEXT } from './request.ts';
import { PAGE_SCRIPT, PAGE_STYLE } from './page-assets.ts';

export interface PageOptions {
  readonly nonce: string;
  readonly details: JobDetails;
  readonly hasChanges: boolean;
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);
}

export function jobPage({ nonce, details, hasChanges }: PageOptions): string {
  const { job, title } = details;
  const policy = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>${job.id}</title>
<style nonce="${nonce}">${PAGE_STYLE}</style>
</head>
<body>
<main data-step="${escapeHtml(job.updatedAt)}" data-page="${nonce}">
<header><h1>${shown(title ?? job.id)}</h1><p>${facts(details)}</p></header>
${track(details)}
${notice(details)}
${controls(details, hasChanges)}
${details.documents.map((document) => section(document, documentToRead(details))).join('\n')}
</main>
<script nonce="${nonce}">${PAGE_SCRIPT}</script>
</body>
</html>`;
}

const shown = (text: string): string => escapeHtml(printable(text));

function facts({ job, running, cost, ...rest }: JobDetails): string {
  const state = running ? `${job.stage}: running` : stateOf({ job, running, ...rest });
  const band = job.riskBand ?? job.ruleBand;
  return [
    job.id,
    state,
    ...(band === null ? [] : [`${band} risk`]),
    ...(cost.runs === 0
      ? []
      : [`estimated cost $${cost.estimatedUsd.toFixed(2)} in ${String(cost.runs)} runs`]),
  ]
    .map((fact) => `<span>${escapeHtml(fact)}</span>`)
    .join('');
}

function track({ job }: JobDetails): string {
  const now = STAGES.indexOf(job.stage);
  const items = STAGES.map((stage, at) => {
    const passed = at < now || (at === now && job.status === 'done');
    const mark = passed ? ' class="passed"' : at === now ? ' aria-current="step"' : '';
    return `<li${mark}>${stage}</li>`;
  });
  return `<ol class="track" aria-label="Stages">${items.join('')}</ol>`;
}

/** The document a person needs for the next step; it is open from the start. */
function documentToRead({ job, needsAnswers, documents }: JobDetails): string | undefined {
  const wanted =
    job.stage === 'spec-approval'
      ? 'spec.md'
      : needsAnswers
        ? 'intake.md'
        : job.stage === 'merge'
          ? 'evidence.md'
          : job.stage === 'verify'
            ? 'verify.md'
            : 'last-problem.md';
  return documents.some(({ name }) => name === wanted) ? wanted : documents[0]?.name;
}

function notice({ job, running, held, preview }: JobDetails): string {
  if (held !== undefined) {
    const file = `.factory/jobs/${job.id}/integrity-hold.txt`;
    return `<p class="notice" role="alert">An earlier step changed something outside the job: ${shown(held)}. Look at it and undo it, then delete ${file} to go on.</p>`;
  }
  if (!running) {
    const matters = job.stage === 'merge' && preview !== undefined;
    return matters ? `<p class="notice">${shown(preview)}</p>` : '';
  }
  return '<p class="notice">The job runs in the terminal. If nothing runs there any more, Run continues it after you delete its run.lock file.</p>';
}

const isEnd = (action: ActionId): boolean => action === 'cancel' || action === 'finish';

const button = (action: ActionId, main: boolean): string =>
  `<button data-action="${action}"${main ? ' class="main"' : ''}>${ACTIONS[action]}</button>`;

function controls(details: JobDetails, hasChanges: boolean): string {
  const [next] = actionsOf(details);
  const actions = offeredActions(details, hasChanges);
  const plain = actions.filter((action) => !WITH_TEXT.has(action));
  const written = actions.find((action) => WITH_TEXT.has(action));
  const bar = plain.map((action) => button(action, action === next && !isEnd(action)));
  const words =
    written === undefined
      ? ''
      : `<div class="words"><label for="text">${
          written === 'answer' ? 'Your answers' : 'What should change in the spec?'
        }</label><textarea id="text" rows="4" maxlength="${String(MAX_TEXT)}"></textarea>${button(written, written === next)}</div>`;
  return `<div class="bar">${bar.join('')}</div>${words}`;
}

function lineClass(line: string, fenced: boolean): string {
  if (fenced) return 'code';
  return /^#{1,6} /.test(line) ? 'heading' : '';
}

/** Every line of the text, in order; headings and code only look different. */
function lines(text: string): string {
  let fence: string | undefined;
  return printable(text)
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      const inside = fence !== undefined || mark !== undefined;
      if (fence === undefined) fence = mark;
      else if (mark?.startsWith(fence) === true && line.trim() === mark) fence = undefined;
      const kind = lineClass(line, inside);
      return `<span${kind === '' ? '' : ` class="${kind}"`}>${escapeHtml(line)}\n</span>`;
    })
    .join('');
}

function section({ name, title, text }: JobDocument, open: string | undefined): string {
  const state = name === open ? ' open' : '';
  return `<details data-name="${escapeHtml(name)}"${state}><summary>${escapeHtml(title)}</summary><pre>${lines(text)}</pre></details>`;
}
