import type { Port } from '@/hub/port.ts';

/**
 * Two connected ports that treat a message as the IDE does: it arrives later, as what is
 * left of it after JSON. `said` sees every message.
 */
export function jsonChannel(said: (text: string) => void = () => undefined): readonly [Port, Port] {
  const [one, other] = [new Set<Listener>(), new Set<Listener>()];
  return [port(one, other, said), port(other, one, said)];
}

type Listener = (message: unknown) => void;

function port(mine: Set<Listener>, theirs: Set<Listener>, said: (text: string) => void): Port {
  return {
    post(message) {
      const text = JSON.stringify(message);
      said(text);
      setTimeout(() => {
        for (const listener of theirs) listener(JSON.parse(text));
      }, 0);
    },
    onMessage(listener) {
      mine.add(listener);
      return () => mine.delete(listener);
    },
  };
}
