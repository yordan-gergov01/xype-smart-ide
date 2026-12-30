import type { Job, JobDetails, JobSummary } from 'factory-spine';

/** A job's summary, active at intake unless told otherwise. */
export function sampleJob(
  job: Partial<Job> = {},
  rest: Partial<Omit<JobSummary, 'job'>> = {},
): JobSummary {
  const at = '2026-12-23T10:00:00.000Z';
  return {
    job: {
      schemaVersion: 2,
      id: 'issue-5',
      issue: 5,
      stage: 'intake',
      status: 'active',
      reviewRound: 0,
      ruleBand: null,
      riskBand: null,
      createdAt: at,
      updatedAt: at,
      history: [],
      ...job,
    },
    title: 'Greet',
    running: false,
    holder: undefined,
    cutOff: false,
    held: undefined,
    needsAnswers: false,
    canSendSpecBack: false,
    ...rest,
  };
}

export function sampleDetails(
  summary: JobSummary,
  rest: Partial<Omit<JobDetails, keyof JobSummary>> = {},
): JobDetails {
  return {
    pull: undefined,
    preview: undefined,
    cost: { runs: 0, estimatedUsd: 0 },
    usage: undefined,
    documents: [],
    ...summary,
    ...rest,
  };
}
