// Asks for the jobs of the recent projects. A slow project, such as one on a disk that is
// asleep, holds back neither the others nor the page.

import { homeJobs, type HomeJobs } from './jobs.ts';
import type { RecentProject } from './recent.ts';

/** How long the page waits before it shows what is there. */
const WAIT_MS = 1000;

export class JobReader {
  readonly #projects: readonly RecentProject[];
  readonly #read: (project: RecentProject) => Promise<unknown>;
  readonly #waitMs: number;
  readonly #answers: unknown[] = [];
  /** At most one read per project, however often the page asks. */
  readonly #reading = new Map<number, Promise<void>>();

  constructor(
    projects: readonly RecentProject[],
    read: (project: RecentProject) => Promise<unknown>,
    waitMs = WAIT_MS,
  ) {
    this.#projects = projects;
    this.#read = read;
    this.#waitMs = waitMs;
  }

  /** The jobs as far as they are known; a late answer is in the next one. */
  async refresh(): Promise<HomeJobs> {
    const reads = this.#projects.map((project, at) => this.#ask(project, at));
    let timer: NodeJS.Timeout | undefined;
    const enough = new Promise<void>((done) => (timer = setTimeout(done, this.#waitMs)));
    await Promise.race([Promise.all(reads), enough]);
    clearTimeout(timer);
    return homeJobs(this.#projects, this.#answers);
  }

  #ask(project: RecentProject, at: number): Promise<void> {
    const running = this.#reading.get(at);
    if (running !== undefined) return running;
    const read = this.#answer(project, at).finally(() => this.#reading.delete(at));
    this.#reading.set(at, read);
    return read;
  }

  async #answer(project: RecentProject, at: number): Promise<void> {
    try {
      this.#answers[at] = await this.#read(project);
    } catch {
      // `xype-ai` is off, as in an untrusted workspace: home shows no jobs.
      this.#answers[at] = undefined;
    }
  }
}
