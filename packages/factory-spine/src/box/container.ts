import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { BOX } from 'xype-config';

import type { BoxEnding } from '#spine/box/box.ts';
import type { AskOptions, Docker } from '#spine/box/docker.ts';
import { PROXY_ENV, REGISTRY_PROXY } from '#spine/box/registry-proxy.ts';
import { BoxError } from '#spine/errors.ts';
import type { BoxUse } from '#spine/run-facts.ts';

/** Every image has this folder, writable for all; a volume of the box's own stands there. */
export const HOME = '/var/tmp/home';
export const PROJECT = '/var/tmp/project';
/** The spine's own files; the commands' user can read them only. */
const OWN = '/var/tmp/xype';

/** The box's own process, which the commands cannot end. */
export const KEEPER = '1001:1001';
/** All of a project's commands. */
const WORKER = '1000:1000';

/** Finds everything of a project again, and everything of one box. */
export const LABEL = 'xype.box';
export const OF_BOX = 'xype.box.of';

/** What every container the spine starts must live with. */
export const CLOSED: readonly string[] = [
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
  '--read-only',
  '--init',
];

/** What the box's own process looks like in a list of processes. */
const KEEPS = 'sleep ';

const uidOf = (row: string): string => row.trim().split(/\s+/)[0] ?? '';

export interface RunOptions {
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  /** Lets the command reach the registries and these hosts. */
  readonly network?: readonly string[];
}

const envFlags = (env: Readonly<Record<string, string>>): string[] =>
  Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]);

/** A running box, by its name. The spine and the box server each hold one. */
export class Container {
  readonly #docker: Docker;
  readonly name: string;
  readonly label: string;

  constructor(docker: Docker, name: string, label: string) {
    this.#docker = docker;
    this.name = name;
    this.label = label;
  }

  /** Runs one of the spine's own short commands in the project as the commands' user. */
  tell(
    what: string,
    words: readonly string[],
    options?: AskOptions,
    dir = PROJECT,
  ): Promise<Buffer> {
    const input = options?.input === undefined ? [] : ['-i'];
    const at = ['exec', ...input, '-u', WORKER, '-w', dir, this.name];
    return this.#docker.do(what, [...at, ...words], options);
  }

  /** Puts a file of the spine's in the box; returns its path there. */
  async place(name: string, text: string): Promise<string> {
    const path = `${OWN}/${name}`;
    const write = ['sh', '-c', `umask 022 && mkdir -p ${OWN} && cat > ${path}`];
    const at = ['exec', '-i', '-u', KEEPER, this.name];
    await this.#docker.do('a file could not be put into it', [...at, ...write], { input: text });
    return path;
  }

  /** Runs a command of the project; nothing it started is left when this resolves. */
  async run(
    words: readonly string[],
    { env = {}, timeoutMs, network }: RunOptions,
    signal: AbortSignal,
  ): Promise<BoxEnding> {
    const work = (more: Readonly<Record<string, string>>): Promise<BoxEnding> =>
      this.#run(words, { ...env, ...more }, timeoutMs, signal);
    // The spine's own git in the box can have started what an earlier command set up there.
    await this.#endAll();
    return network === undefined
      ? work({})
      : this.#online(network, () => work(PROXY_ENV), timeoutMs);
  }

  async #run(
    words: readonly string[],
    env: Readonly<Record<string, string>>,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<BoxEnding> {
    const args = ['exec', '-u', WORKER, '-w', PROJECT, ...envFlags(env), this.name, ...words];
    const stop = (): Promise<void> => this.#endAll();
    try {
      return await this.#docker.follow(args, { timeoutMs, signal, stop });
    } finally {
      await this.#endAll();
    }
  }

  /** What the kernel counted for the box; undefined where it does not, or the box is gone. */
  async use(): Promise<BoxUse | undefined> {
    const read = `cd /sys/fs/cgroup && echo "peak $(cat memory.peak)" && cat cpu.stat memory.events`;
    // The box's own tools, not some an earlier command could have put before them.
    const ask = [
      'exec',
      '-u',
      KEEPER,
      '-e',
      'PATH=/usr/bin:/bin',
      this.name,
      '/bin/sh',
      '-c',
      read,
    ];
    const limits = { timeoutMs: BOX.useMs, maxBytes: BOX.maxUseAnswer };
    const { code, stdout } = await this.#docker.ask(ask, limits);
    if (code !== 0) return undefined;
    const text = stdout.toString('utf8');
    const number = (name: string): number =>
      Number(new RegExp(`^${name} (\\d{1,15})$`, 'm').exec(text)?.[1] ?? NaN);
    const [peak, cpu, killed] = ['peak', 'usage_usec', 'oom_kill'].map(number);
    if (![peak, cpu, killed].every(Number.isFinite)) return undefined;
    return {
      peakMb: Math.ceil((peak ?? 0) / 1024 ** 2),
      cpuMs: Math.round((cpu ?? 0) / 1000),
      outOfMemory: (killed ?? 0) > 0,
    };
  }

  /**
   * Ends every process of the commands' user; the box itself runs on. A box in which something
   * cannot be ended, or that cannot be looked into, is removed: what is left there must not see
   * the next command, or a network.
   */
  async #endAll(): Promise<void> {
    const until = Date.now() + BOX.endMs;
    while (Date.now() < until) {
      // `kill` ends itself too, so its exit code says nothing.
      const kill = ['exec', '-u', WORKER, this.name, 'sh', '-c', 'kill -9 -1'];
      await this.#docker.ask(kill, { timeoutMs: BOX.endMs });
      if ((await this.#onlyKeeper()) === true) return;
      await sleep(BOX.pollMs);
    }
    await this.remove();
    throw new BoxError('the box failed: a command could not be ended');
  }

  /**
   * Whether only the box's own processes are left; undefined when Docker does not say. The user
   * ids are the engine's, which can differ from those in the box, so the first process, the
   * box's own, tells which is the keeper's. One that ended but still has an id does not count.
   */
  async #onlyKeeper(): Promise<boolean | undefined> {
    const list = ['top', this.name, '-eo', 'uid,pid,stat,args'];
    const { code, stdout } = await this.#docker.ask(list, { timeoutMs: BOX.endMs });
    const rows = stdout.toString('utf8').split('\n').slice(1).filter(Boolean);
    const [keeper] = rows.filter((row) => row.includes(KEEPS)).map(uidOf);
    if (code !== 0 || keeper === undefined) return undefined;
    return rows.every((row) => uidOf(row) === keeper || /^\s*\d+\s+\d+\s+Z/.test(row));
  }

  /** Joins the box to the proxy for the time of `work`, and to nothing else. */
  async #online<T>(
    hosts: readonly string[],
    work: () => Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    const id = `${this.name}-${randomUUID().slice(0, 8)}`;
    const [net, proxy] = [`${id}-net`, `${id}-proxy`];
    const docker = this.#docker;
    const labels = [`--label=${LABEL}=${this.label}`, `--label=${OF_BOX}=${this.name}`];
    const run = ['run', '-d', '--rm', `--name=${proxy}`, ...labels, '--user=1000:1000', ...CLOSED];
    const life = String(timeoutMs + BOX.proxySpareMs);
    const program = [BOX.proxyImage, 'node', '-e', REGISTRY_PROXY, life, ...hosts];
    try {
      await docker.do('its network could not be made', [
        'network',
        'create',
        '--internal',
        '--opt=com.docker.network.bridge.gateway_mode_ipv4=isolated',
        ...labels,
        net,
      ]);
      const limits = [`--memory=${BOX.proxyMemory}`, `--pids-limit=${String(BOX.proxyProcesses)}`];
      await docker.do('its proxy could not start', [...run, ...limits, ...program], {
        timeoutMs: BOX.pullTimeoutMs,
      });
      await docker.do('its proxy could not be reached', [
        'network',
        'connect',
        '--alias=xype-proxy',
        net,
        proxy,
      ]);
      await this.#untilReady(proxy);
      await this.#move('none', net);
      try {
        return await work();
      } finally {
        await this.#move(net, 'none');
      }
    } finally {
      await docker.ask(['rm', '-f', proxy]);
      await docker.ask(['network', 'rm', '-f', net]);
    }
  }

  async #untilReady(proxy: string): Promise<void> {
    for (let i = 0; i < BOX.proxyTries; i += 1) {
      const { stdout } = await this.#docker.ask(['logs', proxy]);
      if (stdout.includes('ready')) return;
      await sleep(BOX.pollMs);
    }
    throw new BoxError('the box failed: its proxy did not start');
  }

  /** A box that cannot leave a network must not go on. */
  async #move(from: string, to: string): Promise<void> {
    try {
      const what = 'its network could not be changed';
      await this.#docker.do(what, ['network', 'disconnect', from, this.name]);
      await this.#docker.do(what, ['network', 'connect', to, this.name]);
    } catch (error) {
      await this.remove();
      throw error;
    }
  }

  /** Removes the box, and the proxy and network of a command that was cut off. */
  async remove(): Promise<void> {
    await this.#docker.ask(['rm', '-f', '-v', this.name]);
    await removeAll(this.#docker, `${OF_BOX}=${this.name}`);
  }
}

/** Removes every container and network with this label. */
export async function removeAll(docker: Docker, label: string): Promise<void> {
  const idsOf = async (args: readonly string[]): Promise<string[]> => {
    const { stdout } = await docker.ask([...args, '-q', '--filter', `label=${label}`]);
    return stdout.toString('utf8').split(/\s+/).filter(Boolean);
  };
  const containers = await idsOf(['ps', '-a']);
  if (containers.length > 0) await docker.ask(['rm', '-f', '-v', ...containers]);
  const networks = await idsOf(['network', 'ls']);
  if (networks.length > 0) await docker.ask(['network', 'rm', '-f', ...networks]);
}
