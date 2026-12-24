import './styles.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app.tsx';
import { browserHost } from './host/browser-host.ts';

// The composition root: the one place that picks a host. Slice 5.4 adds the IDE's here.
const root = document.getElementById('root');
if (root === null) throw new Error('the page has no #root');
createRoot(root).render(
  <StrictMode>
    <App host={browserHost()} />
  </StrictMode>,
);
