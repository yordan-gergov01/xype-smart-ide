import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { STAGE_GUARD_POLICY } from 'factory-pack';

import {
  INSTALL_TIMEOUT_MS,
  type Box,
  type BoxEnding,
  type Boxes,
  type BoxOrder,
  type BoxScript,
  type BoxServer,
} from '#spine/box/box.ts';
import {
  CLOSED,
  Container,
  HOME,
  KEEPER,
  LABEL,
  PROJECT,
  removeAll,
} from '#spine/box/container.ts';
import { Docker, enginesOf, findDocker, type DockerAt } from '#spine/box/docker.ts';
import type { ServerOrder } from '#spine/box/server.ts';
import { BoxError } from '#spine/errors.ts';
import type { Env } from '#spine/find-program.ts';
import { gitPack } from '#spine/git.ts';

/** A box ends by itself after this, also when nothing is left to remove it. */
const LIFE_SECONDS = 6 * 60 * 60;
const BUILD_TIMEOUT_MS = 30 * 60_000;
const ASK_MS = 20_000;
const PROCESSES = 2048;

const NOT_FOUND =
  'Docker was not found. Agents only run commands in a closed Docker box: install Docker ' +
  'Desktop (https://docs.docker.com/desktop/), start it, then try again.';
const NOT_RUNNING =
  'Docker does not run. Agents only run commands in a closed Docker box: start Docker Desktop, ' +
  'wait until it says that it is running, then try again.';
const NOT_LINUX =
  'Docker runs Windows containers. Switch it to Linux containers (in the menu of its icon in ' +
  'the taskbar), then try again.';

/** The first engine whose internal networks do not reach the machine they are on. */
const OLDEST = 28;
const TOO_OLD =
  'Docker is too old for a closed box: update Docker Desktop (Docker 28 or newer), then try again.';

export interface DockerBoxesOptions {
  readonly env: Env;
  /** The person's home folder, where Docker Desktop can have its socket. */
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** A folder of XYPE's own for the settings Docker gets, which are none. */
  readonly config: string;
}

interface Engine {
  readonly at: DockerAt;
  readonly docker: Docker;
  /** Three quarters of what Docker has, so its own machine goes on working. */
  readonly memory: string;
}

/** Hides every file of the image's own that is not the project's from its git. */
const HIDE_LEFTOVERS =
  'printf "/.xype-in\\n/.xype-out\\n" >> .git/info/exclude && git reset -q --hard && ' +
  'git ls-files -z -o --exclude-standard --directory | tr "\\0" "\\n" | sed "s|^|/|" > ../left && ' +
  'cat ../left >> .git/info/exclude && rm ../left';

/** Boxes as Docker containers (ADR-0058). */
export class DockerBoxes implements Boxes {
  readonly #options: DockerBoxesOptions;
  #engine: Engine | undefined;

  constructor(options: DockerBoxesOptions) {
    this.#options = options;
  }

  async ready(signal: AbortSignal): Promise<void> {
    this.#engine = await this.#find(signal);
  }

  async open(order: BoxOrder, report: (line: string) => void, signal: AbortSignal): Promise<Box> {
    const engine = (this.#engine ??= await this.#find(signal));
    const image = await imageOf(engine.docker, order.dockerfile, report, signal);
    const box = await start(engine, image, order.label);
    try {
      await fill(box, order);
      report('installing the project\u2019s libraries in the box');
      const path = await box.place('install.sh', order.install);
      const { hosts } = order.settings;
      const options = { timeoutMs: INSTALL_TIMEOUT_MS, network: hosts };
      const installed = await box.run(['sh', path], options, signal);
      if (installed.aborted) throw new BoxError('the box was stopped while it was made');
      await box.tell('the project could not be prepared', ['sh', '-c', HIDE_LEFTOVERS]);
      return new DockerBox(box, { installed, order, docker: engine.at, installFile: path });
    } catch (error) {
      await box.remove();
      throw error;
    }
  }

  async sweep(label: string): Promise<void> {
    const engine = this.#engine;
    if (engine !== undefined) await removeAll(engine.docker, `${LABEL}=${label}`);
  }

  async #find(signal: AbortSignal): Promise<Engine> {
    const { env, home, platform, config } = this.#options;
    const file = findDocker(env, platform);
    if (file === undefined) throw new BoxError(NOT_FOUND);
    await mkdir(config, { recursive: true });
    for (const engine of enginesOf(home, platform)) {
      const at = { file, engine, config };
      const docker = new Docker(at);
      const args = ['info', '--format', '{{.OSType}} {{.MemTotal}} {{.ServerVersion}}'];
      const { code, stdout } = await docker.ask(args, { timeoutMs: ASK_MS, signal });
      const [system, bytes, version = ''] = stdout.toString('utf8').trim().split(' ');
      if (code !== 0 || !(Number(bytes) > 0)) continue;
      if (system !== 'linux') throw new BoxError(NOT_LINUX);
      if (Number.parseInt(version, 10) < OLDEST) throw new BoxError(TOO_OLD);
      const memory = `${String(Math.floor((Number(bytes) * 0.75) / 1024 ** 2))}m`;
      return { at, docker, memory };
    }
    throw new BoxError(NOT_RUNNING);
  }
}

/** The project's image, made when this text was not seen before. */
async function imageOf(
  docker: Docker,
  dockerfile: string,
  report: (line: string) => void,
  signal: AbortSignal,
): Promise<string> {
  const hash = createHash('sha256').update(dockerfile).digest('hex').slice(0, 16);
  const tag = `xype-box:${hash}`;
  if ((await docker.ask(['image', 'inspect', tag])).code === 0) return tag;
  report('making the image of the box from .factory/box.Dockerfile; the first time takes minutes');
  const built = await docker.ask(['build', '-q', '-t', tag, '-'], {
    input: dockerfile,
    timeoutMs: BUILD_TIMEOUT_MS,
    signal,
  });
  if (built.code !== 0) {
    throw new BoxError(
      'the image of the box could not be made from .factory/box.Dockerfile; run ' +
        '`docker build - < .factory/box.Dockerfile` to see why',
    );
  }
  return tag;
}

async function start({ docker, memory }: Engine, image: string, label: string): Promise<Container> {
  const name = `xype-box-${randomUUID()}`;
  const limits = [
    `--memory=${memory}`,
    `--memory-swap=${memory}`,
    `--pids-limit=${String(PROCESSES)}`,
    '--shm-size=512m',
  ];
  const own = ['-v', '/tmp', '-v', '/var/tmp', '-e', `HOME=${HOME}`, '-e', 'CI=true'];
  // Settings of the engine could name a proxy for containers; these win over them.
  const noProxy = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY'];
  await docker.do('it could not start', [
    'run',
    '-d',
    '--rm',
    `--name=${name}`,
    `--label=${LABEL}=${label}`,
    '--network=none',
    `--user=${KEEPER}`,
    ...CLOSED,
    ...limits,
    ...own,
    '-e',
    'XYPE_BOX=1',
    ...noProxy.flatMap((variable) => ['-e', `${variable}=`]),
    '--entrypoint=sleep',
    image,
    String(LIFE_SECONDS),
  ]);
  return new Container(docker, name, label);
}

/** The project at `head`, with the base next to it and no other history, remote or setting. */
async function fill(box: Container, { repository, base, head }: BoxOrder): Promise<void> {
  const what = 'the project could not be put into it (its image needs git and sh)';
  const make = `mkdir -p ${HOME} && git init -q ${PROJECT}`;
  await box.tell(what, ['sh', '-c', make], {}, '/var/tmp');
  const commits = [...new Set([base, head])];
  const wanted = [...commits.map((sha) => `--shallow ${sha}`), ...commits];
  await box.tell(what, ['git', 'index-pack', '--stdin'], {
    input: gitPack(repository, wanted),
    timeoutMs: 10 * 60_000,
  });
  const checkout = `cat > .git/shallow && git update-ref --no-deref HEAD ${head} && git reset -q --hard`;
  const input = `${commits.join('\n')}\n`;
  await box.tell(what, ['sh', '-c', checkout], { input, timeoutMs: 10 * 60_000 });
}

const BOX_SERVER_FILE = fileURLToPath(new URL('./server.ts', import.meta.url));

/** The box server, which the integrity check watches: one file as shipped, here a folder. */
export const BOX_PROGRAM =
  basename(dirname(BOX_SERVER_FILE)) === 'box' ? dirname(BOX_SERVER_FILE) : BOX_SERVER_FILE;

interface Made {
  readonly installed: BoxEnding;
  readonly order: BoxOrder;
  readonly docker: DockerAt;
  readonly installFile: string;
}

class DockerBox implements Box {
  readonly #container: Container;
  readonly #made: Made;

  constructor(container: Container, made: Made) {
    this.#container = container;
    this.#made = made;
  }

  get installed(): BoxEnding {
    return this.#made.installed;
  }

  server(worktree: string): BoxServer {
    const { order, docker, installFile, installed } = this.#made;
    const { name, label } = this.#container;
    const told: ServerOrder = {
      docker,
      box: { name, label },
      worktree,
      commands: [...order.settings.commands],
      hosts: order.settings.hosts,
      installFile,
      installed: installed.exitCode === 0,
      policy: STAGE_GUARD_POLICY,
    };
    const text = Buffer.from(JSON.stringify(told)).toString('base64');
    return { command: process.execPath, args: [BOX_SERVER_FILE, text] };
  }

  async script({ text, env, timeoutMs }: BoxScript, signal: AbortSignal): Promise<BoxEnding> {
    const path = await this.#container.place(`${randomUUID()}.sh`, text);
    return this.#container.run(['sh', path], { env, timeoutMs }, signal);
  }

  close(): Promise<void> {
    return this.#container.remove();
  }
}
