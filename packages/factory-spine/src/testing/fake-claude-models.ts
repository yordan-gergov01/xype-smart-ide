import type { ClaudeModel, ClaudeModels } from '#spine/claude-models.ts';
import { ClaudeAuthError } from '#spine/errors.ts';

export const SAMPLE_MODELS: readonly ClaudeModel[] = [
  { name: 'claude-opus-5-6', about: 'For complex work' },
  { name: 'claude-sonnet-5-6', about: 'For everyday tasks' },
];

/** A list given in-process; it passes the same contract as `ClaudeCliModels`. */
export class FakeClaudeModels implements ClaudeModels {
  readonly #models: readonly ClaudeModel[] | 'broken';

  constructor(models: readonly ClaudeModel[] | 'broken' = SAMPLE_MODELS) {
    this.#models = models;
  }

  list(signal: AbortSignal): Promise<readonly ClaudeModel[]> {
    if (signal.aborted || this.#models === 'broken') {
      return Promise.reject(new ClaudeAuthError('claude did not say which models it has'));
    }
    return Promise.resolve(this.#models);
  }
}
