// The page as a whole, with its own script running: what stays over a redraw, and what a
// click sends.

import { beforeEach, expect, it } from 'vitest';

import type { Job } from 'factory-spine';

import { activityUpdate } from './activity-view.ts';
import { jobPage } from './page.ts';
import { openPage, type Part, type ShownPage } from './testing/dom.ts';
import { sampleDetails, sampleJob } from './testing/sample.ts';

let state: unknown;
let sent: unknown[];
let shown: ShownPage;

beforeEach(() => {
  [state, sent] = [undefined, []];
});

/** Draws the page as the IDE does: a new document each time, the kept state from before. */
function draw(job: Partial<Job> = {}): void {
  const spec = sampleJob(
    { stage: 'spec-approval', status: 'waiting-human', ...job },
    { canSendSpecBack: true },
  );
  const documents = ['spec.md', 'issue.md'].map((name) => ({ name, title: name, text: name }));
  const details = sampleDetails(spec, { documents });
  shown = openPage(jobPage({ nonce: 'n', details, hasChanges: true, activity: [] }), {
    getState: () => state,
    setState: (kept) => (state = structuredClone(kept)),
    postMessage: (message) => sent.push(message),
  });
}

const all = (selector: string): Part[] => [...shown.document.querySelectorAll(selector)];
function one(selector: string): Part {
  const [found] = all(selector);
  if (found === undefined) throw new Error(`nothing is ${selector}`);
  return found;
}
const click = (selector: string): void => {
  one(selector).click();
};
const open = (): (string | undefined)[] =>
  all('section[data-name]')
    .filter((part) => !part.hidden)
    .map((part) => part.dataset.name);
const TOGGLE = 'section:not([hidden]) [data-original]';

it('keeps the open document and the written words over a redraw, until the job moves on', () => {
  draw();
  expect(open()).toEqual(['spec.md']);
  click('[data-show="issue.md"]');
  one('#text').value = 'smaller';
  one('#text').dispatchEvent(new shown.Event('input'));
  draw();
  expect(open()).toEqual(['issue.md']);
  expect(one('[aria-current="true"]').textContent).toContain('issue.md');
  expect(one('#text').value).toBe('smaller');
  expect(one('details.back').open).toBe(true);
  draw({ updatedAt: '2026-12-24T10:00:00.000Z' });
  expect(open()).toEqual(['spec.md']);
  expect(one('#text').value).toBe('');
});

it('changes between the readable and the original text of every document', () => {
  draw();
  const originals = (): boolean[] => all('.original').map((part) => !part.hidden);
  expect(originals()).toEqual([false, false]);
  click(TOGGLE);
  expect(originals()).toEqual([true, true]);
  draw();
  expect(originals()).toEqual([true, true]);
  click(TOGGLE);
  expect(originals()).toEqual([false, false]);
});

it('sends an action with the words, and nothing for reading', () => {
  draw();
  one('#text').value = 'smaller';
  click('[data-show="issue.md"]');
  click(TOGGLE);
  expect(sent).toEqual([]);
  click('[data-action="send-back"]');
  expect(sent).toEqual([{ page: 'n', action: 'send-back', text: 'smaller' }]);
});

it('takes new lines of a run without being drawn again', () => {
  const lines = [{ at: '', kind: 'step', text: 'first' }] as const;
  const details = sampleDetails(sampleJob({ stage: 'build' }, { running: true }));
  shown = openPage(jobPage({ nonce: 'n', details, hasChanges: false, activity: lines }), {
    getState: () => state,
    setState: () => undefined,
    postMessage: (message) => sent.push(message),
  });
  const more = [...lines, { at: '', kind: 'tool', text: 'reads <i>' }] as const;
  shown.dispatchEvent(new shown.MessageEvent('message', { data: activityUpdate(more, true) }));
  expect(all('.activity li').map(({ textContent }) => textContent)).toEqual(['first', 'reads <i>']);
  shown.dispatchEvent(new shown.MessageEvent('message', { data: {} }));
  expect(all('.activity li')).toHaveLength(2);
});
