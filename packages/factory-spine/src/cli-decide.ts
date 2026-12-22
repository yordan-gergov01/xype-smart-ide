import { jobLine, type FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { JobFolder } from '#spine/job-folder.ts';
import {
  answerIntake,
  approveSpec,
  needsAnswers,
  requestSpecChanges,
  specToApprove,
} from '#spine/owner-decisions.ts';
import { printable } from '#spine/printable.ts';
import { canSendSpecBack } from '#spine/transitions.ts';

const DECISIONS = new Set(['approve-spec', 'request-spec-changes', 'resume']);

/**
 * The decisions that carry text between the person and the agents: approving a spec,
 * sending it back, answering intake. Undefined when the plain transition is enough.
 */
export async function decideWithText(
  name: string,
  id: string,
  command: FactoryCommand,
): Promise<number | undefined> {
  if (!DECISIONS.has(name)) return undefined;
  if (!command.interactive) {
    throw new FactoryError(`${name} needs a person at an interactive terminal`);
  }
  const { spine, out, wiring } = command;
  const folder = new JobFolder(command.root);
  if (name === 'resume') {
    if (!needsAnswers(await spine.get(id))) return undefined;
    const seen = (await folder.read(id, 'intake.md')) ?? '';
    out(printable(seen));
    const text = await wiring.ask('Your answers');
    out(jobLine(await answerIntake(spine, folder, id, { seen, text })));
    return 0;
  }
  if (name === 'request-spec-changes') {
    if (!canSendSpecBack(await spine.get(id))) {
      throw new FactoryError(`${id} has no spec to send back now`);
    }
    const text = await wiring.ask('What should change in the spec?');
    out(jobLine(await requestSpecChanges(spine, folder, id, text)));
    return 0;
  }
  const spec = await specToApprove(spine, folder, id);
  out(printable(spec));
  const lines = String(spec.trimEnd().split('\n').length);
  if (!(await wiring.confirm(`Approve this spec for ${id} (${lines} lines above)? [y/N] `))) {
    out('Not approved; the job still waits.');
    return 0;
  }
  out(jobLine(await approveSpec(spine, folder, id, spec)));
  return 0;
}
