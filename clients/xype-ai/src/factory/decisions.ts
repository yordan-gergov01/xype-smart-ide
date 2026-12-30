// A person's decisions, taken by the spine's own commands with the IDE's dialogs in the
// place of the terminal: every check the command line makes holds here too.

import { printable, proofText, runCli, type FactoryWiring } from 'factory-spine';

export type Decision =
  /** `seen` is the text the page showed; any other text is not approved. */
  | { readonly kind: 'approve'; readonly id: string; readonly seen: string }
  | { readonly kind: 'answer'; readonly id: string; readonly seen: string; readonly text: string }
  | { readonly kind: 'send-back'; readonly id: string; readonly text: string }
  /** `seen` is the pull request the page showed, as `mergeTarget` writes it. */
  | { readonly kind: 'merge'; readonly id: string; readonly seen: string }
  | {
      readonly kind:
        'resume' | 'record-merge' | 'cancel' | 'recover' | 'allow-more' | 'check-again';
      readonly id: string;
    }
  /** `seen` is the report of the browser checks, empty when there is none. */
  | { readonly kind: 'finish'; readonly id: string; readonly seen: string }
  | { readonly kind: 'create'; readonly issue: string };

export interface Person {
  /** A dialog the person must answer; false for anything but a clear yes. */
  confirm(question: string, yes: string): Promise<boolean>;
}

export interface Outcome {
  readonly done: boolean;
  /** Why it was refused, or everything the command said; the job's new state comes last. */
  readonly message: string;
}

const COMMANDS = {
  approve: 'approve-spec',
  answer: 'resume',
  'send-back': 'request-spec-changes',
  resume: 'resume',
  'allow-more': 'allow-more',
  'check-again': 'check-again',
  merge: 'merge',
  'record-merge': 'mark-merged',
  finish: 'finish-unverified',
  cancel: 'cancel',
  recover: 'recover',
  create: 'create',
} as const satisfies Record<Decision['kind'], string>;

/** The person said no: nothing to report. */
const NOT_TAKEN: Outcome = { done: false, message: '' };
const CHANGED = 'It changed while you read it. Read it again.';

/** The question for a decision the command itself asks nothing about. */
function questionFor(decision: Decision): readonly [question: string, yes: string] | undefined {
  switch (decision.kind) {
    case 'answer':
      return [`Send these answers to ${decision.id}?\n\n${decision.text}`, 'Send answers'];
    case 'send-back':
      return [`Send ${decision.id} back to the spec?\n\n${decision.text}`, 'Send back'];
    case 'resume':
      return [`Let ${decision.id} go on?`, 'Try again'];
    case 'record-merge':
      return [`Record that the pull request of ${decision.id} is merged?`, 'Record merge'];
    case 'cancel':
      return [`Cancel ${decision.id}? It cannot be continued.`, 'Cancel job'];
    default:
      return undefined;
  }
}

/** The words of a question the command itself asks, for a dialog. */
function answerTo(
  decision: Decision,
  question: string,
  notes: readonly string[],
): readonly [yes: string, words: string] {
  if (decision.kind === 'approve') {
    const words = `Approve the spec of ${decision.id} as you just read it?`;
    return ['Approve', [words, ...notes].join('\n\n')];
  }
  if (decision.kind === 'allow-more') return ['Allow more', [question, ...notes].join('\n\n')];
  if (decision.kind === 'check-again') return ['Check again', question];
  // The page shows the browser checks; a dialog is too small for them.
  if (decision.kind === 'finish') return ['Finish', question];
  const seen = decision.kind === 'merge' ? printable(decision.seen) : '';
  return ['Merge', [question, seen, ...notes].join('\n\n')];
}

/** The text the command prints before its question, as the page showed it. */
function shownText(decision: Decision): string | undefined {
  if (decision.kind === 'finish') return proofText(decision.id, decision.seen);
  return 'seen' in decision ? printable(decision.seen) : undefined;
}

function argumentsOf(decision: Decision): readonly string[] {
  return [decision.kind === 'create' ? decision.issue : decision.id];
}

export async function decide(
  root: string,
  decision: Decision,
  { wiring, person }: { readonly wiring: FactoryWiring; readonly person: Person },
): Promise<Outcome> {
  const text = 'text' in decision ? decision.text.trim() : '';
  if ('text' in decision && text === '') return { done: false, message: 'Write something first.' };
  const asked = questionFor(decision);
  if (asked !== undefined && !(await person.confirm(...asked))) return NOT_TAKEN;

  const said: string[] = [];
  let stopped: Outcome | undefined;
  const seen = shownText(decision);
  /** What the command said besides the text the person has on the page. */
  const notes = (): readonly string[] => said.filter((line) => line !== seen);
  /** The command has just printed the text it is about to act on. */
  const sawIt = (): boolean => {
    const same = seen === undefined || said.at(-1) === seen;
    if (!same) stopped = { done: false, message: CHANGED };
    return same;
  };
  const code = await runCli([COMMANDS[decision.kind], ...argumentsOf(decision), '--root', root], {
    out: (line) => said.push(line),
    err: (line) => said.push(line),
    interactive: true,
    cwd: root,
    wiring: {
      ...wiring,
      confirm: async (question) => {
        if (!sawIt()) return false;
        const [yes, words] = answerTo(decision, question.replace(/\s*\[y\/N\]\s*$/, ''), notes());
        const agreed = await person.confirm(words, yes);
        if (!agreed) stopped = NOT_TAKEN;
        return agreed;
      },
      ask: () => Promise.resolve(sawIt() ? text : ''),
    },
  });
  if (stopped !== undefined) return stopped;
  return { done: code === 0, message: notes().join('\n') };
}
