import type { AgentVersion, AgentWork, RunUse } from '@/hub/reports.ts';
import { Table } from '@/ui/figures.tsx';
import { counted, dayName, duration, megabytes, money, named, short, whole } from '@/ui/format.ts';
import { Heads, NOT_COUNTED, Numbers, ofAll } from '@/ui/numbers.tsx';

interface AgentTablesProps {
  readonly agents: readonly AgentWork[];
  readonly versions: readonly AgentVersion[];
}

export function AgentTables({ agents, versions }: AgentTablesProps) {
  if (agents.length === 0) return <p className="quiet">No agent ran in these jobs.</p>;
  return (
    <>
      <Work agents={agents} />
      <Use agents={agents} />
      <Versions versions={versions} />
    </>
  );
}

function Work({ agents }: { readonly agents: readonly AgentWork[] }) {
  const heads = [
    ...['Runs', 'Failed', 'Out of turns or money', 'Repeated itself', 'Complete answers'],
    ...['Median turns', 'Median time', 'Estimated cost'],
  ];
  return (
    <>
      <Table title="Agents">
        <Heads first="Agent" rest={heads} />
        <tbody>
          {agents.map((work) => (
            <tr key={work.agent}>
              <th scope="row">{named(work.agent)}</th>
              <Numbers
                values={[
                  whole(work.runs),
                  whole(work.failed),
                  whole(work.usedUp),
                  ofAll(work.noProgress),
                  ofAll(work.accepted),
                  whole(work.medianTurns),
                  duration(work.medianSeconds),
                  money(work.estimatedCostUsd),
                ]}
              />
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        A failed run ended with an error, whatever the reason; the two columns after it say how many
        of them ran out or repeated themselves. “Repeated itself” are runs the factory stopped for
        making the same call again and again. An answer is complete when the document has every part
        it must have; it says nothing about whether it is right, and which model wrote it is not
        recorded. The builder hands in code and not a document, so none is counted for it. Fewer
        turns are not better by themselves.
      </p>
    </>
  );
}

type Counts = Readonly<Record<string, number>> | null;

/** The sum of some counts, or of all; with how many runs told, where not all of them did. */
function sumOf(counts: Counts, told: string, names?: readonly string[]): string {
  if (counts === null) return NOT_COUNTED;
  const values = names === undefined ? Object.values(counts) : names.map((name) => counts[name]);
  return `${short(values.reduce<number>((all, value) => all + (value ?? 0), 0))}${told}`;
}

function useOf(use: RunUse, runs: number): readonly string[] {
  const { tools, busy, tokens, peakMb, cpuSeconds } = use;
  const fewer = (told: number): string =>
    told === use.counted ? '' : ` (${counted(told, 'run')})`;
  const [ofTokens, ofBoxes] = [fewer(use.tokensTold), fewer(use.boxesTold)];
  return [
    ofAll({ hits: use.counted, of: runs }),
    sumOf(tools, '', ['read', 'grep', 'glob']),
    sumOf(tools, '', ['edit', 'write']),
    sumOf(tools, '', ['command']),
    sumOf(tokens, ofTokens, ['input', 'cache_read', 'cache_write']),
    sumOf(tokens, ofTokens, ['output']),
    sumOf(busy, ''),
    peakMb === null ? NOT_COUNTED : `${megabytes(peakMb)}${ofBoxes}`,
    cpuSeconds === null ? NOT_COUNTED : `${duration(cpuSeconds)}${ofBoxes}`,
  ];
}

function Use({ agents }: { readonly agents: readonly AgentWork[] }) {
  const heads = [
    ...['Runs that tell', 'Reads', 'Changes', 'Commands', 'Tokens in', 'Tokens out'],
    ...['Asked again', 'Most memory', 'Processor time'],
  ];
  return (
    <>
      <Table title="What the agents used">
        <Heads first="Agent" rest={heads} />
        <tbody>
          {agents.map(({ agent, runs, use }) => (
            <tr key={agent}>
              <th scope="row">{named(agent)}</th>
              <Numbers values={useOf(use, runs)} />
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        Sums over the runs that tell; where fewer told a number, it says how many. Reads are files
        read and searched. “Asked again” are requests Claude Code repeated because the service did
        not answer. Only the test writer and the builder have a box, and so memory and processor
        time.
      </p>
    </>
  );
}

function Versions({ versions }: { readonly versions: readonly AgentVersion[] }) {
  const heads = [
    ...['Instructions', 'Used', 'Runs', 'Failed', 'Median turns', 'Median time', 'Median cost'],
  ];
  return (
    <>
      <Table title="Models and instructions">
        <Heads first="Agent and model" rest={heads} />
        <tbody>
          {versions.map((version) => (
            <tr key={`${version.agent} ${version.model} ${version.instructions ?? ''}`}>
              <th scope="row">
                {named(version.agent)} <span className="quiet">{version.model}</span>
              </th>
              <Numbers
                values={[
                  version.instructions ?? 'Not known',
                  period(version),
                  whole(version.runs),
                  whole(version.failed),
                  whole(version.medianTurns),
                  duration(version.medianSeconds),
                  money(version.medianCostUsd),
                ]}
              />
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        A new row begins when an agent gets another model or other instructions, so before and after
        can be compared. The jobs were not the same, so a difference is not proof.
      </p>
    </>
  );
}

const period = ({ first, last }: AgentVersion): string =>
  first === last ? dayName(first) : `${dayName(first)} to ${dayName(last)}`;
