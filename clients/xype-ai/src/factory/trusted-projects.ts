// The projects a person opened and trusted in this IDE. The extension runs only in a trusted
// workspace, so a project it starts in is one.

import { PANEL } from 'xype-config';

/** Where the list is kept: `globalState` in the IDE. */
export interface ProjectMemory {
  get(name: string): unknown;
  update(name: string, value: unknown): PromiseLike<void>;
}

const NAME = 'xype.factory.trustedProjects';

export function trustedProjects(memory: ProjectMemory): readonly string[] {
  const kept = memory.get(NAME);
  return Array.isArray(kept) ? kept.filter((root) => typeof root === 'string') : [];
}

/** Puts the project first; the ones opened longest ago fall out. */
export async function rememberProject(memory: ProjectMemory, root: string): Promise<void> {
  const others = trustedProjects(memory).filter((other) => other !== root);
  await memory.update(NAME, [root, ...others].slice(0, PANEL.trustedProjects));
}
