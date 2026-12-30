// A page with its script running, without a browser. jsdom brings no types, and the types of
// a browser do not belong in an extension, so the little the tests use is named here.

import { createRequire } from 'node:module';

export interface Part {
  hidden: boolean;
  open: boolean;
  value: string;
  readonly textContent: string;
  readonly dataset: Readonly<Record<string, string | undefined>>;
  click(): void;
  dispatchEvent(event: object): void;
}

export interface ShownPage {
  readonly document: { querySelectorAll(selector: string): Iterable<Part> };
  readonly Event: new (type: string) => object;
  readonly MessageEvent: new (type: string, options: { readonly data: unknown }) => object;
  dispatchEvent(event: object): void;
}

/** What the IDE gives a page. */
export interface PageHost {
  getState(): unknown;
  setState(state: unknown): void;
  postMessage(message: unknown): void;
}

interface Jsdom {
  readonly JSDOM: new (
    html: string,
    options: { runScripts: 'dangerously'; beforeParse(window: Record<string, unknown>): void },
  ) => { readonly window: ShownPage };
}

// Loaded with the file: on a busy machine it takes seconds, which no test's limit should pay.
const { JSDOM } = createRequire(import.meta.url)('jsdom') as Jsdom;

export function openPage(html: string, host: PageHost): ShownPage {
  const options = {
    runScripts: 'dangerously' as const,
    beforeParse: (window: Record<string, unknown>) => {
      window.acquireVsCodeApi = () => host;
    },
  };
  return new JSDOM(html, options).window;
}
