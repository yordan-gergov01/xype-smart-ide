import './styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app.tsx';
import { browserHost } from './host/browser-host.ts';
import { ideHost, type IdeApi } from './host/ide-host.ts';

declare global {
  interface Window {
    /** Only in a tab of the IDE. */
    readonly acquireVsCodeApi?: () => IdeApi;
  }
}

// The composition root: the one place that picks a host.
const root = document.getElementById('root');
if (root === null) throw new Error('the page has no #root');
const ide = window.acquireVsCodeApi?.();
const host = ide === undefined ? browserHost() : await ideHost(ide);
createRoot(root).render(
  <StrictMode>
    <App host={host} />
  </StrictMode>,
);
