// Answers of the hub's own API (slice 5.1, run on its fakes), and what they mean here.

import { readBoard, readCycleTime, readJob, readSpending } from '@/hub/answers.ts';
import { readEvaluation, readHistory, readJobsPage, readSystem } from '@/hub/report-answers.ts';
import type { Evaluation, JobRecord, JobsPage, SystemReport } from '@/hub/reports.ts';
import type { Params } from '@/hub/params.ts';
import type { Board, Credentials, CycleTime, Period, Spending } from '@/hub/hub.ts';
import answers from './hub-answers.json' with { type: 'json' };

export const ANSWERS = answers;
export const SAMPLE_BOARD: Board = readBoard(answers.board);
export const SAMPLE_SPENDING: Spending = readSpending(answers.spending);
export const SAMPLE_CYCLE_TIME: CycleTime = readCycleTime(answers.cycle_time);
export const NO_CYCLE_TIME: CycleTime = readCycleTime(answers.no_cycle_time);
export const SAMPLE_EVALUATION: Evaluation = readEvaluation(answers.evaluation);
export const NO_EVALUATION: Evaluation = readEvaluation(answers.no_evaluation);
export const SAMPLE_SYSTEM: SystemReport = readSystem(answers.system);
export const NO_SYSTEM: SystemReport = readSystem(answers.no_system);
export const SAMPLE_JOBS: JobsPage = readJobsPage(answers.jobs_behind);
/** A job whose history comes in two pages. */
export const SAMPLE_RECORD: JobRecord = {
  job: readJob(answers.job),
  history: answers.history.flatMap((page) => readHistory(page).entries),
};
export const SAMPLE_ASKED: Params = { from: '2026-12-01', to: '2026-12-01', agent: 'builder' };
export const SAMPLE_PERIOD: Period = { first: '2026-12-07', last: '2026-12-20' };

export const SAMPLE_CREDENTIALS: Credentials = {
  clientId: 'xc_0123456789abcdef',
  clientSecret: 'sample-only',
};
