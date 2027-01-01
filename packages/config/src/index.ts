// Every value of XYPE's TypeScript code that somebody may want to change: limits, times,
// sizes, images and addresses. Change it here and nowhere else (ADR-0059).
//
// Not here, because changing them alone would break something: names of files and events,
// formats, and limits the hub's database or its event API checks as well. The hub has its own
// place: `server/backend/core/settings.py` and `server/common_lib/tuning.py`. What a project
// decides stands in its `.factory/` folder.

// Frozen; marked pure where it is used, so a page is shipped only the groups it reads.
function settings<T extends object>(values: T): Readonly<T> {
  for (const value of Object.values(values) as unknown[]) {
    if (typeof value === 'object' && value !== null) settings(value);
  }
  return Object.freeze(values);
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const KIB = 1024;
const MIB = 1024 * KIB;

/** The models and caps a new project starts with; its `.factory/config.json` then decides. */
export const PROJECT_DEFAULTS = /* @__PURE__ */ settings({
  parallel_jobs: 3,
  review_rounds: 2,
  /**
   * What all runs of a job may use together before a person is asked; every corrected build
   * after failed checks counts as one correction. Ten full agent runs come near these turns.
   */
  job: { max_turns: 600, max_budget_usd: 60, max_minutes: 480, max_corrections: 3 },
  stages: {
    intake: { model: 'claude-sonnet-5-6', max_turns: 30, max_budget_usd: 1 },
    spec: { model: 'claude-opus-5-6', max_turns: 40, max_budget_usd: 3 },
    tests: { model: 'claude-opus-5-6', max_turns: 80, max_budget_usd: 5 },
    build: { model: 'claude-opus-5-6', max_turns: 100, max_budget_usd: 10 },
    review: {
      model: 'claude-sonnet-5-6',
      model_high_risk: 'claude-opus-5-6',
      max_turns: 40,
      max_budget_usd: 2,
    },
    refute: { model: 'claude-sonnet-5-6', max_turns: 30, max_budget_usd: 1.5 },
    risk: { model: 'claude-opus-5-6', max_turns: 30, max_budget_usd: 1 },
  },
});

/** The stages of a job. */
export const JOBS = /* @__PURE__ */ settings({
  /** Only issues with this label enter the factory (brief §3.11). */
  label: 'factory',
  /** Rounds of review without a person. */
  maxReviewRounds: 2,
  /** The time a run counts with whose end nobody saw. */
  killedRunMs: HOUR,
  /** The same call of a tool, with nothing new written in between, before an agent is stopped. */
  sameCalls: 8,
  /** The most a project may allow, whatever its settings say: jobs at once, then per agent run. */
  maxParallel: 8,
  maxTurns: 500,
  maxBudgetUsd: 100,
  /** The same for a whole job. */
  maxJobTurns: 5000,
  maxJobBudgetUsd: 1000,
  maxJobMinutes: 48 * 60,
  maxCorrections: 10,
  /**
   * From this many files that use a changed one themselves, its change is medium risk at least.
   * Measured on this repository: 14 of its 272 code files have as many.
   */
  wideUse: 10,
  /** Lines one run notes for the person who watches; who works now and how it ended always. */
  activityLines: 2000,
  /** The size of the whole record, far below what is read of a job's file. */
  activityBytes: 512 * KIB,
  /** The files with the most users a person is told to read first. */
  readFirst: 10,
});

/** The checks of a build. */
export const GATE = /* @__PURE__ */ settings({
  /** For a whole test suite on a small, busy machine; it only has to end checks that hang. */
  timeoutMs: HOUR,
  minTimeoutMs: SECOND,
  maxTimeoutMs: 2 * HOUR,
  /** The end of the output that is kept, in characters. */
  maxLog: 64 * KIB,
});

/** The closed box (ADR-0058). */
export const BOX = /* @__PURE__ */ settings({
  dockerPage: 'https://docs.docker.com/desktop/',
  /** Runs the proxy to the registries; pinned, and never the project's own image. */
  proxyImage:
    'node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f',
  /** The oldest major version of Docker that can close a box's network. */
  oldestDocker: 28,
  /** Where each toolchain fetches from. Only a project's own can be reached during its install. */
  registries: {
    'Node.js': ['registry.npmjs.org', 'registry.yarnpkg.com'],
    Python: ['pypi.org', 'files.pythonhosted.org'],
    Go: ['proxy.golang.org', 'sum.golang.org'],
    Rust: ['index.crates.io', 'static.crates.io'],
    '.NET': ['api.nuget.org'],
    Maven: ['repo.maven.apache.org', 'repo1.maven.org'],
    Gradle: [
      'repo.maven.apache.org',
      'repo1.maven.org',
      'plugins.gradle.org',
      'plugins-artifacts.gradle.org',
      'services.gradle.org',
    ],
    PHP: ['repo.packagist.org'],
    Ruby: ['rubygems.org', 'index.rubygems.org'],
  },
  /** The official image setup proposes for each toolchain; all have `sh` and `git`. */
  images: {
    'Node.js': 'node:24-bookworm',
    Python: 'python:3.12-bookworm',
    Go: 'golang:1-bookworm',
    Rust: 'rust:1-bookworm',
    '.NET': 'mcr.microsoft.com/dotnet/sdk:9.0',
    Maven: 'maven:3-eclipse-temurin-21',
    Gradle: 'gradle:8-jdk21',
    PHP: 'composer:2',
    Ruby: 'ruby:3-bookworm',
    Make: 'buildpack-deps:bookworm',
  },
  /** The part of Docker's memory a box may use, so Docker's own machine goes on working. */
  memoryShare: 0.75,
  maxProcesses: 2048,
  proxyMemory: '256m',
  proxyProcesses: 64,
  /** For browsers in a project's tests. */
  sharedMemory: '512m',
  /** A box ends by itself after this, also when nothing is left to remove it. */
  lifeSeconds: 6 * 60 * 60,
  /** Installing takes minutes on a slow line, never longer than this. */
  installTimeoutMs: 20 * MINUTE,
  /** Under the half hour after which Claude Code gives up on a silent tool. */
  commandTimeoutMs: 20 * MINUTE,
  buildTimeoutMs: 30 * MINUTE,
  /** Putting the project in, and keeping it the same as the worktree. */
  fillTimeoutMs: 10 * MINUTE,
  syncTimeoutMs: 5 * MINUTE,
  pullTimeoutMs: 5 * MINUTE,
  /** One short question to Docker, and the first one, which finds out whether it runs. */
  askTimeoutMs: MINUTE,
  readyTimeoutMs: 20 * SECOND,
  /** How long a stopped command may take to end before `docker` itself is ended. */
  stopMs: 15 * SECOND,
  /** How often it is looked again whether something has started or ended. */
  pollMs: 100,
  proxyTries: 100,
  /** How long a proxy outlives the command it was made for, when nothing removes it. */
  proxySpareMs: 5 * MINUTE,
  /** Until a command's processes are gone; after it the box is removed. */
  endMs: 30 * SECOND,
  /** What a box used is worth a short wait and a few lines, not more. */
  useMs: 5 * SECOND,
  maxUseAnswer: 16 * 1024,
  /** The end of a command's output that is kept, in characters. */
  maxLog: 64 * KIB,
  /** What an agent gets of it: Claude Code puts a longer answer where the agent cannot read. */
  maxAnswer: 30_000,
  /** Files and bytes one command may bring back, and the list of them. */
  maxFiles: 2000,
  maxBytes: 20 * MIB,
  maxList: 2 * MIB,
  /** Docker's answers in general. */
  maxDockerAnswer: 64 * MIB,
  /** What the commands `show` and `search` print: lines, and found lines per file. */
  showLines: 1500,
  foundLines: 500,
  foundPerFile: 50,
  /** Words an agent may add to a command. */
  maxWords: 200,
  maxWordChars: 4000,
  /** Changed files that are named to the agent. */
  maxNamed: 30,
  /** `.factory/box.json`. */
  maxSettingsBytes: 64 * KIB,
  maxCommands: 40,
  maxHosts: 20,
});

/** The person's own `claude`. */
export const CLAUDE = /* @__PURE__ */ settings({
  installPage: 'https://code.claude.com/docs/en/setup',
  /** How long a stopped session may take to end before it is killed. */
  graceMs: 3 * SECOND,
  statusTimeoutMs: 20 * SECOND,
  maxStatusBytes: 64 * KIB,
  modelsTimeoutMs: 30 * SECOND,
  /** How long output that was written before the end may still come. */
  lastWordsMs: 500,
  maxModels: 50,
  maxModelAbout: 200,
  maxPrompt: 4000,
  /** A longer line of its output is dropped unread. */
  maxLine: MIB,
});

/** Programs the spine starts, and files it reads. */
export const PROGRAMS = /* @__PURE__ */ settings({
  /** After this a further Ctrl+C ends the spine. */
  patienceMs: MINUTE,
  /** How long a program whose IDE is gone may clean up: nobody is left to stop it once more. */
  orphanMs: 5 * MINUTE,
  /**
   * How long the Windows helper may take to answer, and to end what a step started: it waits
   * up to 10 s itself for the ended processes to be gone.
   */
  helperAnswerMs: MINUTE,
  helperEndMs: 15 * SECOND,
  /** Looks at most this often, 10 ms apart, whether a killed group is gone. */
  goneChecks: 100,
  maxLog: 64 * KIB,
  /** The end of what a program says on its error output. */
  stderrTail: 4096,
  gitMaxOutput: 16 * MIB,
  pushTimeoutMs: 5 * MINUTE,
  accountTimeoutMs: 30 * SECOND,
  /** For a program that only has to say that it works. */
  helloTimeoutMs: 10 * SECOND,
  /** A lock that is still not whole after this was cut off while it was written. */
  lockWriteMs: MINUTE,
  /** Tries while Windows holds a file that is replaced. */
  renameTries: 5,
  /** Tries while Windows holds a folder that is removed; a worktree is large. */
  removeTries: 5,
  removeWaitMs: 200,
  removeWorktreeTries: 10,
  /** Files per call of git: Windows limits the length of a command line. */
  pathsPerCall: 50,
});

/** Documents and records of a job, in characters or bytes. */
export const DOCUMENTS = /* @__PURE__ */ settings({
  /** What a person can read before a decision; more could scroll the real text away. */
  maxLines: 400,
  maxChars: 32_768,
  maxAgentOutput: 256 * KIB,
  /** Under the limit of an agent's output, so a reviewer's input is never larger. */
  maxDiff: 200 * KIB,
  maxAgentNotes: 64 * KIB,
  maxConfigBytes: 64 * KIB,
  maxRiskBytes: 64 * KIB,
  maxRiskRules: 200,
  maxRiskGlobs: 100,
  maxJobFile: 256 * KIB,
  maxHistory: 1000,
  maxJobRead: MIB,
  maxModelChoices: 4096,
  /** Files of the watched folders the integrity check compares. */
  maxWatchedFiles: 5000,
  /** Files an agent is told it may not touch. */
  maxRefusedNamed: 5,
  /** GitHub refuses a longer body; the rest leaves room for how it counts characters. */
  maxPullBody: 60_000,
  maxPullContested: 20_000,
  maxPullPart: 6000,
  maxPullTitle: 72,
});

/** What is read of a project. */
export const PROJECT = /* @__PURE__ */ settings({
  maxManifest: 512 * KIB,
  /** Folders with checks of their own: how deep, how many are checked, how many are read. */
  maxDepth: 3,
  maxFolders: 20,
  maxFoldersRead: 50,
  /** Documentation files named to an agent per group; the first group is read whole. */
  maxDocs: 200,
  maxFirstDocs: 15,
  /** A longer line is generated or packed code, not an import a person wrote. */
  maxImportLine: 2000,
  importsTimeoutMs: MINUTE,
  maxImportSettings: 256 * KIB,
  /** The end of the log setup shows when the checks fail, in lines. */
  trialLogLines: 40,
});

/** What comes in from any source of work. */
export const INBOUND = /* @__PURE__ */ settings({
  /** The most the factory reads of one report; GitHub allows no more either. */
  maxTitle: 256,
  maxBody: 65_536,
  maxUrl: 2048,
  /** What a source says about it in one line: its type, its priority, its labels. */
  maxFact: 200,
  /** Of all comments together; the newest count. */
  maxRemarks: 16_384,
});

/** Jira Cloud, as the person who signed in. */
export const JIRA = /* @__PURE__ */ settings({
  /** Its name as a source of work. */
  source: 'jira',
  /** Where a token with scopes works; one without works at the site itself. */
  gateway: 'https://api.atlassian.com',
  /** Where a person makes and revokes a token. */
  tokenPage: 'https://id.atlassian.com/manage-profile/security/api-tokens',
  timeoutMs: 30 * SECOND,
  maxAnswer: 4 * MIB,
  /** One look at the project reads so many tickets, the most important first. */
  ticketsPerPage: 100,
  maxPages: 5,
  commentsPerPage: 100,
  /** So many of the newest tell whether something was said since the last look. */
  comparedComments: 20,
  /** So far back the factory looks for its own comment. */
  maxCommentPages: 10,
  /** How the files it attaches begin. */
  evidenceName: 'xype-evidence-',
  /** What did not work because Jira was busy is done again, after longer and longer waits. */
  tries: 3,
  retryMs: SECOND,
  /** When it asks to wait for longer, the next command goes on. */
  maxRetryMs: 15 * SECOND,
  /** All that is written after one command, whatever Jira does. */
  syncMs: 45 * SECOND,
  /** So long a command waits for another one at the same ticket. */
  lockMs: 5 * SECOND,
  lockStepMs: 250,
});

/** GitHub, through the person's `gh`. */
export const GITHUB = /* @__PURE__ */ settings({
  /** Its name as a source of work. */
  source: 'github',
  host: 'github.com',
  /** Where a person types the short code of a sign-in; no other page is opened for it. */
  signInPage: 'https://github.com/login/device',
  /** Where its command line program comes from. */
  cliPage: 'https://cli.github.com',
  timeoutMs: MINUTE,
  maxOutput: 4 * MIB,
  /** Open issues with the label one look of `watch` reads. */
  maxWaitingIssues: 100,
  /** GitHub allows no more; a higher number would end the list after its first page. */
  issuesPerPage: 100,
  maxIssuePages: 30,
  /** Workflows and bots add their labels after the issue was created. */
  labelWaitMs: 5 * SECOND,
});

/** `watch`: jobs from new issues. */
export const WATCH = /* @__PURE__ */ settings({
  everyMs: MINUTE,
  /** New jobs one watch starts before it stops and a person starts it again. */
  maxJobs: 5,
  /** Failed polls in a row (offline, `gh` signed out) before it gives up. */
  maxFailedPolls: 10,
  /** Failed reads of one issue before it is skipped. */
  maxFailedReads: 3,
});

/** Checks of a deployed project in a browser. */
export const BROWSER = /* @__PURE__ */ settings({
  stepMs: 10 * SECOND,
  checkMs: MINUTE,
  /** Signing in opens a page of its own first. */
  signInMs: 30 * SECOND,
  minCheckMs: SECOND,
  maxCheckMs: 5 * MINUTE,
  graceMs: 3 * SECOND,
  maxChecks: 40,
  maxSteps: 30,
  maxText: 300,
  settleMs: 3 * SECOND,
  /** Far beyond what an agent gets, which is cut only after the check for sign-in values. */
  maxPage: 200_000,
  maxPath: 300,
  pollMs: 100,
  /** For a field that can be used now; longer would give the page time to change. */
  typeMs: 500,
  maxAccountName: 200,
  maxAccountPassword: 400,
});

/** `explore`, a night at the deployed project. */
export const EXPLORER = /* @__PURE__ */ settings({
  /** What a project may set as the length of a night. */
  minMinutes: 5,
  maxMinutes: 240,
  /** Agent runs of one night, whatever its other limits allow. */
  maxRounds: 8,
  /** Documents of the wrong form in a row before the night ends. */
  maxRefused: 2,
  /** Visits in a row in which the browser itself broke, before the night ends. */
  maxBroken: 2,
  visitMs: MINUTE,
  maxPageChars: 12_000,
  maxVisits: 6,
  /** What a project may set as the issues of one night. */
  maxProposals: 10,
  maxFindings: 5,
  maxTitle: 100,
  maxSummary: 1000,
  /** A night may take four hours, and then creates its issues. */
  maxLockMs: 5 * HOUR,
});

/** `retro`, and the proposals it shares with the explorer. */
export const RETRO = /* @__PURE__ */ settings({
  /** The newest jobs only: what an old setting did says nothing about the one of today. */
  lastJobs: 20,
  /** Jobs that have to show a signal before it counts. */
  minJobs: 2,
  tries: 2,
  maxFileChars: 8000,
  maxProposals: 10,
  maxTitle: 100,
  maxProblem: 800,
  maxChange: 1500,
  /** More than the longest list of steps, and three blocks still fit in an issue. */
  maxBlock: 24_000,
});

/** Reporting jobs to the hub. */
export const HUB = /* @__PURE__ */ settings({
  timeoutMs: 10 * SECOND,
  maxAnswerBytes: 64 * KIB,
  /** A token this close to its end is replaced before it is used. */
  tokenMarginMs: 30 * SECOND,
  maxWaitSeconds: 3600,
  restMs: 30 * SECOND,
  /** How long a command waits at its end for what is still being sent. */
  finishMs: 3 * SECOND,
  /** Whether tickets changed is only a hint: a command waits no longer for it. */
  newsMs: 3 * SECOND,
  /** So many tickets the hub takes in one question. */
  ticketsAsked: 50,
  /** Months of work without the hub; beyond it new events are dropped, never old ones. */
  maxWaiting: 10_000,
  heldTries: 6,
});

/** The dashboard. */
export const DASHBOARD = /* @__PURE__ */ settings({
  boardRefreshMs: 2 * SECOND,
  /** The hub runs two reports at a time for everyone, so a busy factory must not flood it. */
  reportRefreshMs: 10 * SECOND,
  /** Longer than the hub works on a report (`REPORT_SECONDS`, server/common_lib/tuning.py). */
  answerMs: 15 * SECOND,
  /** With fewer jobs on either side a difference between two periods says nothing. */
  minCompared: 5,
  /** Three of the hub's keep-alives. */
  silenceMs: 45 * SECOND,
  maxRetryAfterSeconds: 300,
  /** A connection that lasted this long starts its waits from the shortest again. */
  steadyMs: 20 * SECOND,
  maxWaitMs: 30 * SECOND,
  /** The first wait after a lost connection and after a failed question; each next is double. */
  followRetryMs: 500,
  askRetryMs: SECOND,
  /**
   * Requests at once from the tab in the IDE. It needs three; a page that asks for more must
   * not use up the person's requests or the IDE's connections.
   */
  maxCalls: 16,
  /** The part of a token's life after which it is renewed. */
  renewAfter: 0.8,
});

/** The Factory panel and the home page of the IDE. */
export const PANEL = /* @__PURE__ */ settings({
  /** How long a message stays in the status bar. */
  messageMs: 5 * SECOND,
  /** Changes on disk this close together are read once. */
  quietMs: 300,
  /** Unfinished jobs shown of another project, and the length of a title. */
  jobsShown: 10,
  maxTitle: 200,
  maxText: 20_000,
  /** What a dialog shows in full; a longer text opens in the editor before the question. */
  dialogChars: 2500,
  dialogLines: 30,
  /** The newest lines of what a run does, on the job's page. */
  activityShown: 200,
  /** The end of a log on a job's page, in lines, and lines that look like trouble. */
  logTail: 40,
  maxTrouble: 20,
  trustedProjects: 50,
  /** A hidden page is unloaded, so nothing is read while nobody looks. */
  homeRefreshMs: 10 * SECOND,
  /** `xype-ai` answers from memory; a person who has just signed in should see it. */
  signInRefreshMs: 2 * SECOND,
  jobsWaitMs: SECOND,
  recentProjects: 8,
});
