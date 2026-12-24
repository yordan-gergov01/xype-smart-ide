// The job page's script and style. Colours come from the IDE's theme, which XYPE's design
// tokens make in the XYPE IDE; so high contrast and other themes work as they are.

/** Keeps the opened documents, and the written words until the job moves, over redraws. */
export const PAGE_SCRIPT = `
const api = acquireVsCodeApi();
const { step, page } = document.querySelector('main').dataset;
const kept = { text: '', open: {}, ...api.getState() };
if (kept.step !== step) kept.text = '';
kept.step = step;
const field = document.querySelector('#text');
if (field) {
  field.value = kept.text;
  field.addEventListener('input', () => { kept.text = field.value; api.setState(kept); });
}
for (const part of document.querySelectorAll('details')) {
  const { name } = part.dataset;
  if (Object.hasOwn(kept.open, name)) part.open = kept.open[name];
  part.querySelector('summary').addEventListener('click', () => {
    kept.open[name] = !part.open;
    api.setState(kept);
  });
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  const text = field ? field.value : '';
  if (button) api.postMessage({ page, action: button.dataset.action, text });
});
`;

export const PAGE_STYLE = `
body { color: var(--vscode-foreground); font: 13px/1.5 var(--vscode-font-family); padding: 0; }
main { margin: 0 auto; max-width: 960px; padding: 24px; }
h1 { font-size: 20px; font-weight: 600; margin: 0 0 4px; overflow-wrap: anywhere; }
header p { color: var(--vscode-descriptionForeground); display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 0; }
.track { display: flex; flex-wrap: wrap; gap: 4px; list-style: none; margin: 20px 0; padding: 0; }
.track li { border-bottom: 2px solid var(--vscode-widget-border, currentColor); color: var(--vscode-descriptionForeground); padding: 2px 10px 4px 0; }
.track .passed { border-color: var(--vscode-focusBorder); }
.track [aria-current] { border-color: var(--vscode-focusBorder); color: var(--vscode-foreground); font-weight: 600; }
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
.words { display: grid; gap: 6px; justify-items: start; margin: 16px 0 24px; }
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
details { border-top: 1px solid var(--vscode-widget-border, currentColor); padding: 8px 0; }
summary { cursor: pointer; font-weight: 600; }
pre { font: inherit; margin: 12px 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.heading { font-weight: 600; }
.code { font-family: var(--vscode-editor-font-family, monospace); }
`;
