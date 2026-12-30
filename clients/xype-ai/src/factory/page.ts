// The page of one job. It loads nothing: the content security policy allows only this
// page's own style and script. Agents' and issues' text is made readable by `markdown.ts`,
// which never hides or loads anything; the text as it is stays one click away.

import {
  STAGES,
  usageText,
  type ActivityLine,
  type JobDetails,
  type JobDocument,
} from 'factory-spine';
import { PANEL } from 'xype-config';

import { activityHtml } from './activity-view.ts';
import { ACTIONS, actionsOf, offeredActions, WITH_TEXT, type ActionId } from './actions.ts';
import { STAGE_NAMES, stateOf } from './board.ts';
import { documentHtml, grouped, originalHtml, standingOf } from './documents.ts';
import { guideOf } from './guide.ts';
import { escapeHtml, shown } from './html.ts';
import { PAGE_SCRIPT, PAGE_STYLE } from './page-assets.ts';

export interface PageOptions {
  readonly nonce: string;
  readonly details: JobDetails;
  readonly hasChanges: boolean;
  /** The job runs, and this window started it. */
  readonly canStop?: boolean;
  /** What the last run did so far, undefined when it cannot be read; later lines are messages. */
  readonly activity: readonly ActivityLine[] | undefined;
}

export function jobPage(options: PageOptions): string {
  const { nonce, details, hasChanges, canStop = false, activity } = options;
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
${notice(details, canStop)}
${controls(details, { hasChanges, canStop })}
${activityHtml(activity, details.running)}
${reader(details)}
</main>
<script nonce="${nonce}">${PAGE_SCRIPT}</script>
</body>
</html>`;
}

function facts({ job, running, cost, usage, ...rest }: JobDetails): string {
  const state = running ? `${job.stage}: running` : stateOf({ job, running, ...rest });
  const band = job.riskBand ?? job.ruleBand;
  return [
    job.id,
    state,
    ...(band === null ? [] : [`${band} risk`]),
    // The numbers of the whole job hold the cost too, also of runs that broke off.
    ...(cost.runs === 0 || usage !== undefined
      ? []
      : [`estimated cost $${cost.estimatedUsd.toFixed(2)} in ${String(cost.runs)} runs`]),
    ...(usage === undefined ? [] : [`used ${usageText(usage.used, usage.allowed)}`]),
  ]
    .map((fact) => `<span>${escapeHtml(fact)}</span>`)
    .join('');
}

function track({ job }: JobDetails): string {
  const now = STAGES.indexOf(job.stage);
  const items = STAGES.map((stage, at) => {
    const passed = at < now || (at === now && job.status === 'done');
    const mark = passed ? ' class="passed"' : at === now ? ' aria-current="step"' : '';
    return `<li${mark}>${STAGE_NAMES[stage] ?? stage}</li>`;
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

function notice(details: JobDetails, canStop: boolean): string {
  const { job, running, held, preview } = details;
  // A run that was cut off is recovered first; what is held is shown after it.
  if (held !== undefined && !details.cutOff) {
    const file = `.factory/jobs/${job.id}/integrity-hold.txt`;
    return `<p class="notice" role="alert">An earlier step changed something outside the job: ${shown(held)}. Look at it and undo it, then delete ${file} to go on.</p>`;
  }
  const checked = job.stage === 'merge' && preview !== undefined && !running;
  const words = checked ? `<p>${shown(preview)}</p>` : '';
  return `<div class="guide"><p>${escapeHtml(guideOf(details, canStop))}</p>${words}</div>`;
}

const isEnd = (action: ActionId): boolean => action === 'cancel' || action === 'finish';

const button = (action: ActionId, main: boolean): string =>
  `<button data-action="${action}"${main ? ' class="main"' : ''}>${ACTIONS[action]}</button>`;

/** Answers are asked for, so their field is open; sending back is the exception. */
function wordsField(action: ActionId, main: boolean): string {
  const field = (label: string): string =>
    `<label for="text">${label}</label><textarea id="text" rows="4" maxlength="${String(PANEL.maxText)}"></textarea>${button(action, main)}`;
  if (action === 'answer') return `<div class="words">${field('Your answers')}</div>`;
  return `<details class="back"><summary>Something should change</summary><div class="words">${field('What should change in the spec?')}</div></details>`;
}

function controls(
  details: JobDetails,
  can: { readonly hasChanges: boolean; readonly canStop: boolean },
): string {
  const [next] = actionsOf(details);
  const actions = offeredActions(details, can);
  const plain = actions.filter((action) => !WITH_TEXT.has(action));
  const written = actions.find((action) => WITH_TEXT.has(action));
  const bar = plain.map((action) => button(action, action === next && !isEnd(action)));
  const words = written === undefined ? '' : wordsField(written, written === next);
  return `<div class="bar">${bar.join('')}</div>${words}`;
}

/** The list of documents beside the open one. Without any there is nothing to read yet. */
function reader(details: JobDetails): string {
  if (details.documents.length === 0) return '';
  const open = documentToRead(details);
  // The list follows the work; what the spine puts first is only the most telling.
  const list = grouped(details.documents).map(
    ({ name, documents }) =>
      `<p class="group">${name}</p>${documents.map((one) => entry(one, details, open)).join('')}`,
  );
  const parts = details.documents.map((document) => section(document, details, open));
  return `<div class="reader"><nav aria-label="Documents">${list.join('')}</nav><div class="parts">${parts.join('\n')}</div></div>`;
}

function entry(document: JobDocument, details: JobDetails, open: string | undefined): string {
  const { name, title } = document;
  const standing = standingOf(document, details);
  const words =
    standing === undefined ? '' : `<small class="${standing.tone}">${standing.words}</small>`;
  const now = name === open ? ' aria-current="true"' : '';
  return `<button data-show="${escapeHtml(name)}"${now}><span>${escapeHtml(title)}</span>${words}</button>`;
}

function section(document: JobDocument, details: JobDetails, open: string | undefined): string {
  const { name, title } = document;
  const hidden = name === open ? '' : ' hidden';
  return (
    `<section data-name="${escapeHtml(name)}" aria-label="${escapeHtml(title)}"${hidden}>` +
    `<div class="title"><h2>${escapeHtml(title)}</h2>` +
    '<button data-original aria-pressed="false">Show original</button></div>' +
    `<div class="readable">${documentHtml(document, details)}</div>` +
    `<pre class="original" hidden>\n${originalHtml(document)}</pre></section>`
  );
}
