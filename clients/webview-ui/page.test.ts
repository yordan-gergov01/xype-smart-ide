import { readFileSync } from 'node:fs';

import { colors } from '@xype/design-tokens';
import { expect, test } from 'vitest';

import config, { contentSecurityPolicy, hubProxy, POLICY } from './vite.config.ts';

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

test('the policy allows the page its own origin and nothing else', () => {
  expect(POLICY).toMatch(/^default-src 'none'; /);
  const sources = POLICY.split('; ').map((rule) => rule.split(' ').slice(1).join(' '));
  expect(new Set(sources)).toEqual(new Set(["'none'", "'self'"]));
});

test('the build puts the policy into the page', () => {
  expect(config).toMatchObject({ plugins: [contentSecurityPolicy] });
  const transform = contentSecurityPolicy.transformIndexHtml as () => unknown;
  expect(transform()).toMatchObject([
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY } },
  ]);
});

test('the server that serves the build sends the same policy, and forbids framing', () => {
  const nginx = read('../../deploy/docker/edge/nginx.conf');
  const headers = [
    ...nginx.matchAll(/^\s*add_header Content-Security-Policy "([^"]*)" always;$/gm),
  ];
  expect(headers.map(([, policy]) => policy)).toEqual([`${POLICY}; frame-ancestors 'none'`]);
});

test('the development server sends secrets to another machine over https only', () => {
  expect(() => hubProxy('http://hub.example:8000')).toThrow('https');
  expect(Object.keys(hubProxy('https://hub.example'))).toEqual(['/api/v1/']);
  expect(Object.keys(hubProxy('http://127.0.0.1:8000'))).toEqual(['/api/v1/']);
  expect(hubProxy(undefined)).toEqual({});
});

test('the page needs nothing the policy forbids', () => {
  expect(read('index.html')).not.toMatch(/<style|style=|\son\w+=|https?:|<script(?![^>]*src=)/);
  expect(config).toMatchObject({ base: './', envDir: false, build: { assetsInlineLimit: 0 } });
});

test('the styles name tokens, never colours of their own', () => {
  const styles = read('src/styles.css');
  expect(styles).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl|url\(/i);
  const known = Object.keys(colors.dark).map((name) =>
    name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
  );
  const used = [...styles.matchAll(/var\(--xype-(?!font-)([a-z-]+)/g)].map(([, name]) => name);
  expect(used.filter((name) => !known.includes(name ?? ''))).toEqual([]);
});
