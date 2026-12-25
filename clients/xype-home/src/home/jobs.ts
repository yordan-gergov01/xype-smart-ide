// The unfinished factory jobs of the recent projects. `xype-ai` reads them; its answers come
// from another extension, so they are read defensively like the recent projects.

import { escapeHtml } from './html.ts';
import type { RecentProject } from './recent.ts';

/** In the order a person should look at them. */
const GROUPS = ['Needs you', 'Running', 'Ready to run'] as const;

export interface HomeJob {
  /** What the page sends back; it names a listed job and nothing else. */
  readonly ref: string;
  readonly project: RecentProject;
  readonly id: string;
  readonly title: string;
  readonly group: (typeof GROUPS)[number];
  readonly state: string;
}

export interface HomeJobs {
  readonly jobs: readonly HomeJob[];
  /** The projects with more jobs than are listed. */
  readonly more: readonly { readonly project: RecentProject; readonly count: number }[];
  /** The projects whose jobs could not be read. */
  readonly broken: readonly RecentProject[];
}

export const NO_JOBS: HomeJobs = { jobs: [], more: [], broken: [] };

/** Whether to ask `xype-ai` about the project at all; what it may read, it decides itself. */
export function mayRead({ kind, uri }: RecentProject): boolean {
  return kind === 'folder' && uri.scheme === 'file' && uri.authority === '';
}

/** `answers[n]` is what `xype-ai` said about `projects[n]`. */
export function homeJobs(
  projects: readonly RecentProject[],
  answers: readonly unknown[],
): HomeJobs {
  const jobs = projects.flatMap((project, at) => toJobs(project, at, answers[at]));
  return {
    jobs: GROUPS.flatMap((group) => jobs.filter((job) => job.group === group)),
    more: projects.flatMap((project, at) => {
      const answer = answers[at];
      const count = isRecord(answer) ? answer['more'] : undefined;
      return typeof count === 'number' && count > 0 ? [{ project, count }] : [];
    }),
    broken: projects.filter((_, at) => {
      const answer = answers[at];
      return isRecord(answer) && answer['broken'] === true;
    }),
  };
}

function toJobs(project: RecentProject, at: number, answer: unknown): readonly HomeJob[] {
  const list = isRecord(answer) ? answer['jobs'] : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry: unknown): HomeJob[] => {
    if (!isRecord(entry)) return [];
    const { id, title, state } = entry;
    const group = GROUPS.find((name) => name === entry['group']);
    if (typeof id !== 'string' || typeof title !== 'string' || typeof state !== 'string') return [];
    return group ? [{ ref: `${String(at)}/${id}`, project, id, title, group, state }] : [];
  });
}

/** The inside of the page's jobs section; empty when there is nothing to say. */
export function jobsHtml({ jobs, more, broken }: HomeJobs): string {
  if (jobs.length === 0 && broken.length === 0) return '';
  const items = jobs.map(
    ({ ref, project, id, title, group, state }) =>
      `<li><button data-job="${escapeHtml(ref)}"><strong>${escapeHtml(title || id)}</strong> ` +
      `<span>${escapeHtml(`${project.name} · ${group} · ${state}`)}</span></button></li>`,
  );
  const list = items.length === 0 ? '' : `<ul class="rows">${items.join('')}</ul>`;
  const notes = [
    ...more.map(({ project, count }) => `${String(count)} more in ${project.name}.`),
    ...broken.map(({ name }) => `The jobs of ${name} cannot be read. Open the project to see why.`),
  ].map((note) => `<p>${escapeHtml(note)}</p>`);
  return `<h2 id="jobs-title">Jobs</h2>${list}${notes.join('')}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
