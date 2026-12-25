import type { Host } from './host.ts';

import { MessageHub } from '@/hub/message-hub.ts';
import type { Port } from '@/hub/port.ts';

/** What the IDE gives a page in a tab of its own; it can be taken once. */
export interface IdeApi {
  postMessage(message: unknown): void;
}

const LIGHT = ['vscode-light', 'vscode-high-contrast-light'];

/** A tab of the IDE: the extension reaches the hub and keeps the session (ADR-0054). */
export async function ideHost(api: IdeApi): Promise<Host> {
  const port: Port = {
    post(message) {
      api.postMessage(message);
    },
    onMessage(listener) {
      const hear = ({ data }: MessageEvent<unknown>) => {
        listener(data);
      };
      window.addEventListener('message', hear);
      return () => {
        window.removeEventListener('message', hear);
      };
    },
  };
  return {
    hub: await MessageHub.connect(port),
    sessionNote: 'The IDE keeps both, encrypted, until you sign out.',
    watchTheme(apply) {
      const { classList } = document.body;
      const tell = () => {
        apply(LIGHT.some((name) => classList.contains(name)) ? 'light' : 'dark');
      };
      tell();
      const observer = new MutationObserver(tell);
      observer.observe(document.body, { attributeFilter: ['class'] });
      return () => {
        observer.disconnect();
      };
    },
  };
}
