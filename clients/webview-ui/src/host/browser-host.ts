import type { Host } from './host.ts';

import { HttpHub } from '@/hub/http-hub.ts';

/** A tab on the hub's own origin: the hub allows no other origin to call it. */
export function browserHost(): Host {
  const light = window.matchMedia('(prefers-color-scheme: light)');
  return {
    hub: new HttpHub(new URL('/api/v1/', window.location.href).href),
    sessionNote: 'This tab forgets the session when you close or reload it.',
    watchTheme(apply) {
      const tell = () => {
        apply(light.matches ? 'light' : 'dark');
      };
      tell();
      light.addEventListener('change', tell);
      return () => {
        light.removeEventListener('change', tell);
      };
    },
  };
}
