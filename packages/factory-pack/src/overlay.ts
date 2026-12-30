import { readFileSync } from 'node:fs';

import { PROJECT_DEFAULTS } from 'xype-config';

/** The pack's own version; an overlay records the version it was made from. */
export const PACK_VERSION = '0.1.0';

/** Turn, budget and model limits of one agent stage, as written in `.factory/config.json`. */
export interface StageDefaults {
  readonly model: string;
  readonly model_high_risk?: string;
  readonly max_turns: number;
  readonly max_budget_usd: number;
}

/** What all runs of one job may use together. */
export interface JobDefaults {
  readonly max_turns: number;
  readonly max_budget_usd: number;
  readonly max_minutes: number;
  readonly max_corrections: number;
}

/** The shape of `.factory/config.json`; the spine validates it when it reads the file. */
export interface OverlayConfig {
  readonly pack: string;
  readonly parallel_jobs: number;
  readonly review_rounds: number;
  readonly job: JobDefaults;
  readonly stages: Readonly<Record<string, StageDefaults>>;
}

/** Defaults from brief §3 and §3.14. */
export function defaultConfig(): OverlayConfig {
  return { pack: PACK_VERSION, ...PROJECT_DEFAULTS };
}

/** One file `init` writes, relative to `.factory/`. */
export interface OverlayFile {
  readonly name: string;
  readonly content: string;
  readonly executable: boolean;
}

function template(name: string): string {
  return readFileSync(new URL(`./templates/overlay/${name}`, import.meta.url), 'utf8');
}

/** Every file of a new overlay, in the order `init` writes them. */
export function overlayFiles(): readonly OverlayFile[] {
  return [
    {
      name: 'config.json',
      content: `${JSON.stringify(defaultConfig(), null, 2)}\n`,
      executable: false,
    },
    { name: 'checks.sh', content: template('checks.sh'), executable: true },
    { name: 'install.sh', content: template('install.sh'), executable: true },
    { name: 'box.Dockerfile', content: template('box.Dockerfile'), executable: false },
    { name: 'box.json', content: template('box.json'), executable: false },
    { name: 'deep-checks.sh', content: template('deep-checks.sh'), executable: true },
    { name: 'risk.json', content: template('risk.json'), executable: false },
    { name: 'README.md', content: template('README.md'), executable: false },
  ];
}
