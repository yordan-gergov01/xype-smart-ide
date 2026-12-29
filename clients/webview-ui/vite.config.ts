import { fileURLToPath } from 'node:url';

import { defineConfig, type Plugin, type ProxyOptions } from 'vite';

// The page loads and calls nothing but its own origin. The server that serves it repeats
// this as a header and adds `frame-ancestors`, which a page cannot set itself (README.md).
export const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** In the build only: the dev server injects inline styles and its own script. */
export const contentSecurityPolicy: Plugin = {
  name: 'xype-content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY },
      injectTo: 'head-prepend',
    },
  ],
};

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Forwards the API of the development server; secrets leave this machine over TLS only. */
export function hubProxy(hubUrl: string | undefined): Record<string, ProxyOptions> {
  if (hubUrl === undefined) return {};
  const { protocol, hostname } = new URL(hubUrl);
  if (protocol !== 'https:' && !LOOPBACK.has(hostname)) {
    throw new Error('XYPE_HUB_URL must be https');
  }
  return { '/api/v1/': { target: hubUrl, changeOrigin: true } };
}

const proxy = hubProxy(process.env.XYPE_HUB_URL);
const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // Relative addresses, so the same build works at any path and in an IDE webview.
  base: './',
  // Never read `.env` files; the one setting comes from the environment.
  envDir: false,
  plugins: [contentSecurityPolicy],
  resolve: { alias: { '@': folder('./src') } },
  server: {
    proxy,
    // Not the whole repository: it holds the jobs' specs and reviews.
    fs: {
      allow: [
        '.',
        '../../packages/config',
        '../../packages/design-tokens',
        '../../node_modules',
      ].map(folder),
    },
  },
  preview: { proxy },
  build: {
    // No `data:` addresses: the policy allows images from the origin only.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
});
