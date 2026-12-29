// The recent projects, from `_workbench.getRecentlyOpened`: an internal command, so its
// answer is read defensively and anything unknown is left out.

import { PANEL } from 'xype-config';

export interface RecentProject {
  readonly kind: 'folder' | 'workspace';
  /** What `vscode.Uri.from` takes. */
  readonly uri: UriParts;
  readonly name: string;
  readonly location: string;
}

export interface UriParts {
  readonly scheme: string;
  readonly authority: string;
  readonly path: string;
}

export function recentProjects(answer: unknown): readonly RecentProject[] {
  const list = isRecord(answer) ? answer['workspaces'] : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap(toProject).slice(0, PANEL.recentProjects);
}

function toProject(entry: unknown): RecentProject[] {
  if (!isRecord(entry)) return [];
  const folder = toUri(entry['folderUri']);
  if (folder) return [project('folder', folder)];
  const workspace = isRecord(entry['workspace']) ? entry['workspace'] : {};
  const config = toUri(workspace['configPath']);
  return config ? [project('workspace', config)] : [];
}

function project(kind: RecentProject['kind'], uri: UriParts): RecentProject {
  const segments = uri.path.split('/').filter((part) => part !== '');
  const last = segments.at(-1) ?? uri.path;
  const parent = segments.slice(0, -1).join('/');
  return {
    kind,
    uri,
    name: last.replace(/\.code-workspace$/, ''),
    location: uri.scheme === 'file' ? parent : `${uri.authority} ${parent}`,
  };
}

function toUri(value: unknown): UriParts | undefined {
  if (!isRecord(value)) return undefined;
  const { scheme, authority, path } = value;
  if (typeof scheme !== 'string' || typeof path !== 'string') return undefined;
  return { scheme, authority: typeof authority === 'string' ? authority : '', path };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
