import { describe, expect, it } from 'vitest';

import { JobFileInvalidError } from '#spine/errors.ts';
import { jobProblem, parseJob, serializeJob } from '#spine/job-file.ts';
import { newJob } from '#spine/job.ts';
import { T0, apply } from '#spine/testing/apply.ts';

const valid = apply(newJob(3, T0), { type: 'intake.accepted' });

describe('job files', () => {
  it('round-trips a job', () => {
    expect(parseJob(serializeJob(valid), 'job.json')).toEqual(valid);
  });

  it.each([
    ['a newer schema', { schemaVersion: 3 }, 'schemaVersion'],
    ['an older schema', { schemaVersion: 1 }, 'schemaVersion'],
    ['an unknown rule band', { ruleBand: 'extreme' }, 'ruleBand'],
    ['a final band below the rule band', { ruleBand: 'high', riskBand: 'low' }, 'riskBand'],
    ['an id that is a path', { id: '../x' }, 'id'],
    ['an issue that does not match the id', { issue: 4 }, 'issue'],
    ['an unknown stage', { stage: 'deploy' }, 'stage'],
    ['a third review round', { reviewRound: 3 }, 'reviewRound'],
    ['an unknown risk band', { riskBand: 'extreme' }, 'riskBand'],
    ['a time that is not a time', { updatedAt: 'yesterday' }, 'updatedAt'],
  ])('refuses %s', (_name, patch, field) => {
    expect(jobProblem({ ...valid, ...patch })).toBe(`wrong or missing ${field}`);
  });

  it('refuses a broken history entry', () => {
    const history = [{ ...valid.history[0], actor: 'agent' }];
    expect(jobProblem({ ...valid, history })).toBe('history[0] has a wrong field');
    expect(jobProblem({ ...valid, history: ['x'] })).toBe('history[0] is not an object');
  });

  it('names the file in the error', () => {
    expect(() => parseJob('[]', 'a/job.json')).toThrow(JobFileInvalidError);
    expect(() => parseJob('[]', 'a/job.json')).toThrow(/a\/job\.json is not a valid job file/);
  });
});
