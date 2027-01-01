import type { Measure, Sign } from '@/hub/reports.ts';

interface Words {
  readonly name: string;
  /** What it counts, of what. */
  readonly meaning: string;
}

/** The definition of every number about jobs, as docs/interfaces.md has it. */
export const MEASURE_WORDS: Readonly<Record<Measure, Words>> = {
  spec_first: {
    name: 'Spec approved the first time',
    meaning: 'Jobs whose first spec a person approved, of those a person decided on.',
  },
  checks_first: {
    name: 'Checks passed the first time',
    meaning:
      'Jobs that left the checks with a pass at the first try, of those that got there. A stop for another reason, such as Docker, counts as not passed.',
  },
  review_first: {
    name: 'Review passed the first time',
    meaning:
      'Jobs whose first try at the review let them go on, of those that got there. A review that could not finish counts as not passed.',
  },
  rebuilt: {
    name: 'Built again',
    meaning: 'Jobs with more than one build, of those with any.',
  },
  stopped: {
    name: 'Stopped for a person',
    meaning:
      'Jobs that could not go on alone, of all. The approval of the spec and the merge do not count.',
  },
  untouched: {
    name: 'Merged without help',
    meaning:
      'Merged jobs that no person had to resume, allow more, check again or send back to the spec.',
  },
  escaped: {
    name: 'Not proven after the merge',
    meaning:
      'Merged jobs whose deployed change did not pass every check in the browser, of those that were checked. An agent wrote the checks, so it can also be a wrong check.',
  },
  run_failed: {
    name: 'A run of an agent failed',
    meaning: 'Jobs with a run that ended with an error, of those with a recorded run.',
  },
  no_progress: {
    name: 'An agent repeated itself',
    meaning: 'Jobs with a run that was stopped for repeating a call, of those that tell.',
  },
  used_up: {
    name: 'An agent used up its turns or money',
    meaning: 'Of the jobs with a recorded run. The limit can also be too low for the task.',
  },
  answer_refused: {
    name: 'A document was not complete',
    meaning: 'Jobs in which an agent’s document lacked a part, of those with a checked document.',
  },
  needs_info: {
    name: 'The issue lacked information',
    meaning: 'Jobs that intake stopped to ask a person, of all.',
  },
  spec_returned: {
    name: 'A person sent the spec back',
    meaning: 'At any time, of the jobs whose spec waited for a person.',
  },
  tests_disputed: {
    name: 'The builder refused the tests',
    meaning: 'Of the jobs whose builder answered.',
  },
  tests_weak: {
    name: 'A review found the tests weak',
    meaning: 'Of the jobs that left the review.',
  },
  trouble: {
    name: 'Something around the agents failed',
    meaning:
      'Docker, git, GitHub, the browser, Claude, a lock or Jira, of the jobs that would tell. A trouble with Docker or git can also come from the project or from what an agent left.',
  },
  install_failed: {
    name: 'The project’s install failed',
    meaning: 'Of the jobs that ran a closed box.',
  },
  out_of_memory: {
    name: 'A box ran out of memory',
    meaning: 'Of the jobs whose machine tells.',
  },
  job_limit: {
    name: 'The job reached its limits',
    meaning: 'Turns, money or time of the whole job, of all jobs.',
  },
  checks_failed: {
    name: 'A run of the checks failed',
    meaning: 'Or ran out of time, of the jobs with a recorded run of the checks.',
  },
  findings_refuted: {
    name: 'A finding was rejected',
    meaning: 'By the agent that looks at blockers and majors, of the jobs with known findings.',
  },
};

/** How the jobs went, in the order of a job. */
export const RESULTS = [
  'spec_first',
  'checks_first',
  'review_first',
  'rebuilt',
  'stopped',
  'untouched',
  'escaped',
] as const satisfies readonly Measure[];

/** Signs of where a poor result may come from; one job can show several. */
export const ORIGINS: readonly { readonly name: string; readonly signs: readonly Measure[] }[] = [
  {
    name: 'The agent',
    signs: ['run_failed', 'no_progress', 'used_up', 'answer_refused', 'checks_failed'],
  },
  { name: 'An unclear issue or spec', signs: ['needs_info', 'spec_returned', 'tests_disputed'] },
  { name: 'Missing or weak tests', signs: ['tests_weak'] },
  { name: 'The reviewers', signs: ['findings_refuted'] },
  { name: 'The machine or a connection', signs: ['trouble', 'install_failed', 'out_of_memory'] },
  { name: 'The factory’s limits', signs: ['job_limit'] },
];

export const SIGN_WORDS: Readonly<Record<Sign, Words>> = {
  docker: { name: 'Docker', meaning: 'Can also come from the project or from what an agent left.' },
  git: { name: 'Git', meaning: 'Can also come from the project or from what an agent left.' },
  'code-host': { name: 'GitHub', meaning: 'A push, a pull request or a question that failed.' },
  browser: { name: 'The browser', meaning: 'The checks of a deployed change could not run.' },
  claude: { name: 'Claude', meaning: 'A run that broke off or could not begin.' },
  lock: { name: 'A run that was cut off', meaning: 'Its lock was released and the job recovered.' },
  tracker: { name: 'Jira', meaning: 'A ticket could not follow its job yet: no answer, or busy.' },
  install_failed: { name: 'Install failed', meaning: 'The project’s install script in a box.' },
  out_of_memory: { name: 'Out of memory', meaning: 'A box ended something for want of memory.' },
  job_limit: { name: 'Limits of a job', meaning: 'Its turns, money or time were used up.' },
  max_turns: { name: 'Out of turns', meaning: 'One run of an agent.' },
  max_budget: { name: 'Out of money', meaning: 'One run of an agent.' },
  time_limit: { name: 'Out of time', meaning: 'One run of an agent.' },
  rate_limit: { name: 'Claude: usage limit', meaning: 'Runs that had to ask again for it.' },
  overloaded: { name: 'Claude: overloaded', meaning: 'Runs that had to ask again for it.' },
  server_error: { name: 'Claude: server error', meaning: 'Runs that had to ask again for it.' },
  other_refusal: { name: 'Claude: other reason', meaning: 'Runs that had to ask again for it.' },
};
