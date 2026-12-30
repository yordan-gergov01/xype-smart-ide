// What a run does now, on the job's page. The spine writes these lines; they hold no text of an
// agent, only the names of tools, files and commands.

import type { ActivityLine } from 'factory-spine';
import { PANEL } from 'xype-config';

import { shown } from './html.ts';

const timeOf = (at: string): string => {
  const time = new Date(at);
  return Number.isNaN(time.getTime()) ? '' : time.toTimeString().slice(0, 8);
};

/** Who or what is at work, and since when. */
function nowOf(lines: readonly ActivityLine[], running: boolean): string {
  if (!running) return 'What the last run did';
  const now = lines.findLast(({ kind }) => kind === 'now');
  return now === undefined ? 'The run begins' : `Now: ${now.text}, since ${timeOf(now.at)}`;
}

/** The lines the page shows, the newest last; a message to an open page holds the same. */
export function activityList(lines: readonly ActivityLine[]): string {
  return lines
    .filter(({ kind }) => kind !== 'now')
    .slice(-PANEL.activityShown)
    .map(
      ({ at, kind, text }) =>
        `<li class="${kind}"><time>${timeOf(at)}</time><span>${shown(text)}</span></li>`,
    )
    .join('');
}

export interface ActivityUpdate {
  readonly now: string;
  readonly list: string;
}

export const activityUpdate = (
  lines: readonly ActivityLine[],
  running: boolean,
): ActivityUpdate => ({ now: shown(nowOf(lines, running)), list: activityList(lines) });

const UNREAD: ActivityUpdate = { now: 'What the run does could not be read just now', list: '' };

/**
 * Open while the job runs; afterwards one click away. Nothing when no run was noted yet;
 * `undefined` when the record could not be read.
 */
export function activityHtml(lines: readonly ActivityLine[] | undefined, running: boolean): string {
  if (lines?.length === 0 && !running) return '';
  const { now, list } = lines === undefined ? UNREAD : activityUpdate(lines, running);
  return `<details class="activity"${running ? ' open' : ''}><summary>${now}</summary><ol tabindex="0" aria-label="Steps of the run">${list}</ol></details>`;
}
