// The job page's script and style. Colours come from the IDE's theme, which XYPE's design
// tokens make in the XYPE IDE; so high contrast and other themes work as they are.

/**
 * Keeps the document a person reads, and the written words, over redraws until the job moves
 * on; then the page opens the document of the new step.
 */
export const PAGE_SCRIPT = `
const api = acquireVsCodeApi();
const { step, page } = document.querySelector('main').dataset;
let kept = { text: '', original: false, ...api.getState() };
if (kept.step !== step) kept = { step, text: '', original: false };
const keep = (change) => { Object.assign(kept, change); api.setState(kept); };
const field = document.querySelector('#text');
if (field) {
  field.value = kept.text;
  const back = field.closest('details');
  if (back && kept.text !== '') back.open = true;
  field.addEventListener('input', () => keep({ text: field.value }));
}
const parts = [...document.querySelectorAll('section[data-name]')];
const show = (name) => {
  if (!parts.some((part) => part.dataset.name === name)) return;
  for (const part of parts) part.hidden = part.dataset.name !== name;
  for (const entry of document.querySelectorAll('[data-show]')) {
    if (entry.dataset.show === name) entry.setAttribute('aria-current', 'true');
    else entry.removeAttribute('aria-current');
  }
};
const original = (on) => {
  for (const part of parts) {
    part.querySelector('.readable').hidden = on;
    part.querySelector('.original').hidden = !on;
    part.querySelector('[data-original]').setAttribute('aria-pressed', String(on));
  }
};
show(kept.shown);
original(kept.original);
const steps = document.querySelector('.activity ol');
const follow = () => { steps.scrollTop = steps.scrollHeight; };
if (steps) follow();
window.addEventListener('message', ({ data }) => {
  if (!steps || typeof data.list !== 'string') return;
  // Someone who reads further up is left there.
  const atEnd = steps.scrollHeight - steps.scrollTop - steps.clientHeight < 24;
  document.querySelector('.activity summary').innerHTML = data.now;
  steps.innerHTML = data.list;
  if (atEnd) follow();
});
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const { action, show: name } = button.dataset;
  if (name !== undefined) {
    show(name);
    keep({ shown: name });
  } else if (button.dataset.original !== undefined) {
    original(!kept.original);
    keep({ original: !kept.original });
  } else if (action !== undefined) {
    api.postMessage({ page, action, text: field ? field.value : '' });
  }
});
`;

export const PAGE_STYLE = `
body { color: var(--vscode-foreground); font: 13px/1.5 var(--vscode-font-family); padding: 0; }
main { margin: 0 auto; max-width: 1080px; padding: 24px; }
h1 { font-size: 20px; font-weight: 600; margin: 0 0 4px; overflow-wrap: anywhere; }
header p { color: var(--vscode-descriptionForeground); display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; }
.track { display: flex; flex-wrap: wrap; gap: 4px; list-style: none; margin: 20px 0; padding: 0; }
.track li::first-letter { text-transform: uppercase; }
.track li { display: block; border-bottom: 2px solid var(--vscode-widget-border, currentColor); color: var(--vscode-descriptionForeground); padding: 2px 10px 4px 0; }
.track .passed { border-color: var(--vscode-focusBorder); }
.track [aria-current] { border-color: var(--vscode-focusBorder); color: var(--vscode-foreground); font-weight: 600; }
.guide { background: var(--vscode-textBlockQuote-background); border-left: 3px solid var(--vscode-focusBorder); margin: 0 0 16px; padding: 8px 14px; }
.guide p { margin: 0; }
.notice { border-left: 3px solid var(--vscode-editorWarning-foreground); padding: 4px 12px; }
.bar { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
button {
  background: var(--vscode-button-secondaryBackground);
  border: 1px solid var(--vscode-button-border, transparent);
  color: var(--vscode-button-secondaryForeground);
  cursor: pointer;
  font: inherit;
  padding: 5px 14px;
}
button:hover { background: var(--vscode-button-secondaryHoverBackground); }
button.main { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
button.main:hover { background: var(--vscode-button-hoverBackground); }
:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.words { display: grid; gap: 6px; justify-items: start; margin: 12px 0 16px; }
textarea {
  background: var(--vscode-input-background);
  border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent));
  box-sizing: border-box;
  color: var(--vscode-input-foreground);
  font: inherit;
  padding: 6px 8px;
  resize: vertical;
  width: 100%;
}
[hidden] { display: none !important; }
.activity { border: 1px solid var(--vscode-widget-border, currentColor); margin: 16px 0; padding: 0 14px; }
.activity summary { font-weight: 600; overflow-wrap: anywhere; }
.activity ol { font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; list-style: none; margin: 0 0 10px; max-height: 260px; overflow-y: auto; padding: 0; }
.activity li { display: grid; gap: 12px; grid-template-columns: auto minmax(0, 1fr); overflow-wrap: anywhere; padding: 1px 0; }
.activity time, .activity .tool { color: var(--vscode-descriptionForeground); }
.reader { align-items: start; border-top: 1px solid var(--vscode-widget-border, currentColor); display: grid; gap: 28px; grid-template-columns: 190px minmax(0, 1fr); margin-top: 24px; padding-top: 20px; }
nav { position: sticky; top: 16px; }
.group { color: var(--vscode-descriptionForeground); font-size: 11px; margin: 14px 0 4px 10px; }
.group:first-child { margin-top: 0; }
nav button { background: none; border-color: transparent; color: var(--vscode-foreground); display: block; padding: 5px 10px; text-align: left; width: 100%; }
nav button:hover { background: var(--vscode-list-hoverBackground); }
nav [aria-current] { background: var(--vscode-list-inactiveSelectionBackground); border-color: var(--vscode-focusBorder); font-weight: 600; }
nav small { display: block; font-size: 11px; font-weight: 400; }
small.good, .finding.good { color: var(--vscode-testing-iconPassed, var(--vscode-foreground)); }
small.bad, .finding.bad { color: var(--vscode-errorForeground); }
small.wait { color: var(--vscode-editorWarning-foreground); }
.title { align-items: baseline; display: flex; gap: 12px; justify-content: space-between; }
.title button { font-size: 12px; padding: 2px 10px; }
.title button[aria-pressed="true"] { border-color: var(--vscode-focusBorder); }
h2 { font-size: 18px; font-weight: 600; margin: 0; }
.readable { font-size: 14px; line-height: 1.65; max-width: 76ch; overflow-wrap: anywhere; }
.readable h3 { font-size: 15px; font-weight: 600; margin: 22px 0 6px; }
.readable h4, .readable h5, .readable h6 { font-size: 14px; font-weight: 600; margin: 16px 0 4px; }
.readable p, .readable li span, blockquote { white-space: pre-wrap; }
.readable p { margin: 8px 0; }
.about { color: var(--vscode-descriptionForeground); font-size: 12px; }
.readable ul { list-style: none; margin: 8px 0; padding: 0; }
.readable li { display: grid; gap: 8px; grid-template-columns: auto minmax(0, 1fr); margin: 5px 0; }
.readable li.d1 { margin-left: 20px; }
.readable li.d2 { margin-left: 40px; }
.readable li.d3 { margin-left: 60px; }
.mark { color: var(--vscode-descriptionForeground); min-width: 14px; }
.callout { border: 1px solid var(--vscode-editorWarning-foreground); margin: 20px 0; padding: 0 14px 8px; }
.callout h3 { margin-top: 12px; }
.finding { border-left: 3px solid currentColor; padding-left: 10px; }
code, .code, .original { font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; }
code { background: var(--vscode-textCodeBlock-background); padding: 1px 4px; }
pre { margin: 10px 0; }
.code { background: var(--vscode-textCodeBlock-background); overflow-x: auto; padding: 10px 12px; }
.original { overflow-wrap: anywhere; white-space: pre-wrap; }
blockquote { border-left: 3px solid var(--vscode-widget-border, currentColor); color: var(--vscode-descriptionForeground); margin: 10px 0; padding: 2px 12px; }
table { border-collapse: collapse; margin: 12px 0; }
th, td { border: 1px solid var(--vscode-widget-border, currentColor); padding: 5px 10px; text-align: left; vertical-align: top; }
summary { cursor: pointer; margin: 10px 0; }
@media (max-width: 640px) {
  .reader { grid-template-columns: minmax(0, 1fr); }
  nav { position: static; }
}
`;
