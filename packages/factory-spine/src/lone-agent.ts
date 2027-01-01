import { randomBytes } from 'node:crypto';

import { agentDefinition, type AgentName } from 'factory-pack';

import {
  DocumentRefusedError,
  RunnerError,
  SessionFailedError,
  StageOutputError,
} from '#spine/errors.ts';
import type { StageLimits } from '#spine/factory-config.ts';
import { leaksInJson } from '#spine/leaks.ts';
import { runFailure, usedUp, type ClaudeRunner } from '#spine/runner.ts';
import { prepareExchange, readOutput } from '#spine/stage-io.ts';

export interface LoneAgentDeps {
  readonly runner: ClaudeRunner;
  /** A folder outside the project, empty or with a copy of a commit: nothing in it is kept. */
  readonly work: string;
  readonly systemPromptFile: string;
  /** One line for the person watching; never text of the agent or its inputs. */
  readonly report: (line: string) => void;
}

/** Text of someone else inside marker lines it cannot fake, for an agent to read as data. */
export function marked(name: string, text: string): readonly string[] {
  const nonce = randomBytes(16).toString('hex');
  return [`<<<${name} ${nonce}>>>`, text, `<<<END ${name} ${nonce}>>>`];
}

/** An agent outside any job, whose limits cover all its runs together. */
export class LoneAgent {
  readonly #name: AgentName;
  readonly #deps: LoneAgentDeps;
  readonly #limits: StageLimits;
  /** Why the last answer was refused; the next run reads it. */
  #problem = '';
  turns = 0;
  costUsd = 0;

  constructor(name: AgentName, deps: LoneAgentDeps, limits: StageLimits) {
    this.#name = name;
    this.#deps = deps;
    this.#limits = limits;
  }

  /** What is left of the caps pays for another run. */
  get hasRoom(): boolean {
    const { maxTurns, maxBudgetUsd } = this.#limits;
    return maxTurns - this.turns >= 1 && maxBudgetUsd - this.costUsd >= 0.01;
  }

  /** One run with these files in `.xype-in/`; false when it hit a cap. */
  async run(
    inputs: Readonly<Record<string, string>>,
    label: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const { runner, work, systemPromptFile, report } = this.#deps;
    const { model, maxTurns, maxBudgetUsd } = this.#limits;
    const { permissionMode, allowedTools, disallowedTools, output } = agentDefinition(this.#name);
    await prepareExchange(work, {
      ...inputs,
      ...(this.#problem !== '' && { 'last-problem.md': this.#problem }),
    });
    const prompt =
      `You are the ${this.#name} agent of the XYPE factory. Follow the appended system prompt. ` +
      `Your inputs are in .xype-in/; write .xype-out/${output}.`;
    const left = {
      maxTurns: maxTurns - this.turns,
      maxBudgetUsd: Math.floor((maxBudgetUsd - this.costUsd) * 100) / 100,
    };
    const tools = { permissionMode, allowedTools, disallowedTools };
    const result = await runner.run(
      { prompt, systemPromptFile, model, ...tools, ...left, cwd: work },
      signal,
    );
    this.turns += result.numTurns;
    this.costUsd += result.estimatedCostUsd;
    report(`${label}: ${result.subtype}, ${String(result.numTurns)} turns`);
    if (usedUp(result.subtype)) return false;
    if (result.isError) {
      const why = runFailure(this.#name, model, result);
      throw result.estimatedCostUsd > 0 ? new SessionFailedError(why) : new RunnerError(why);
    }
    return true;
  }

  /** What `parse` reads in the last run's document; undefined when it was refused. */
  async answer<T>(parse: (text: string) => T): Promise<T | undefined> {
    try {
      const { text } = await readOutput(this.#deps.work, agentDefinition(this.#name).output, 'any');
      const leaks = leaksInJson(text);
      if (leaks.length > 0) throw new DocumentRefusedError(`the answer holds ${leaks.join(', ')}`);
      const doc = parse(text);
      this.#problem = '';
      return doc;
    } catch (error) {
      if (!(error instanceof StageOutputError)) throw error;
      this.#problem = `${error.message}\n`;
      this.#deps.report('the answer was refused for its form');
      return undefined;
    }
  }
}
