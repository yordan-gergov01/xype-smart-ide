import { FactoryError, StageOutputError } from '#spine/errors.ts';
import type { RetroConfig } from '#spine/factory-config.ts';
import { LoneAgent, type LoneAgentDeps } from '#spine/lone-agent.ts';
import {
  parseRetroDoc,
  retroFingerprint,
  settledPairs,
  unsupported,
  type RetroProposal,
} from '#spine/retro-docs.ts';
import { SIGNALS, type SignalJobs } from '#spine/signals.ts';

/** A document of the wrong form gets one more try, within the same limits. */
const TRIES = 2;

/** What one look back is made from. */
export interface Look {
  readonly signals: SignalJobs;
  /** Files for the agent next to the signals: records, scores, the factory's settings. */
  readonly inputs: Readonly<Record<string, string>>;
  /** Fingerprints a person has decided on, or still has to. */
  readonly known: ReadonlySet<string>;
}

export interface Retro {
  readonly proposals: readonly RetroProposal[];
  /** Why the others were dropped, in the spine's words. */
  readonly dropped: readonly string[];
  readonly turns: number;
  readonly costUsd: number;
}

const signalsText = (signals: SignalJobs): string =>
  [...signals]
    .map(([signal, jobs]) => `- ${signal} (${SIGNALS[signal]}): ${jobs.join(', ')}\n`)
    .join('');

function inputsOf({ signals, inputs, known }: Look): Readonly<Record<string, string>> {
  const settled = settledPairs(signals, known).map(({ signal, file }) => `- ${signal}: ${file}\n`);
  return {
    ...inputs,
    'signals.md': signalsText(signals),
    ...(settled.length > 0 && { 'settled.md': settled.join('') }),
  };
}

/** Keeps what the records carry, once per signal and file, up to the project's cap. */
function judge(
  proposals: readonly RetroProposal[],
  { signals, known }: Look,
  max: number,
): Pick<Retro, 'proposals' | 'dropped'> {
  const seen = new Set(known);
  const kept: RetroProposal[] = [];
  const dropped: string[] = [];
  for (const proposal of proposals) {
    const mark = retroFingerprint(proposal.signal, proposal.file);
    const why =
      unsupported(proposal, signals) ??
      (seen.has(mark) ? 'it was proposed before' : undefined) ??
      (kept.length >= max ? 'there are more than the config allows' : undefined);
    if (why !== undefined) {
      dropped.push(`${proposal.signal}, ${proposal.file}: ${why}`);
      continue;
    }
    seen.add(mark);
    kept.push(proposal);
  }
  return { proposals: kept, dropped };
}

/** Asks the agent once what to change, and keeps only what the jobs' records carry. */
export async function retro(
  deps: LoneAgentDeps,
  limits: RetroConfig,
  look: Look,
  signal: AbortSignal,
): Promise<Retro> {
  const agent = new LoneAgent('retro', deps, limits);
  const inputs = inputsOf(look);
  for (let attempt = 1; attempt <= TRIES && agent.hasRoom; attempt += 1) {
    if (!(await agent.run(inputs, `try ${String(attempt)}`, signal))) {
      throw new FactoryError('the retro used up its limits before it answered');
    }
    const doc = await agent.answer(parseRetroDoc);
    if (doc !== undefined) {
      const { turns, costUsd } = agent;
      return { ...judge(doc, look, limits.maxProposals), turns, costUsd };
    }
  }
  throw new StageOutputError('the retro gave no answer of the right form');
}
