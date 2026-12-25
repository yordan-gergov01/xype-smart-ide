export interface PageSources {
  /** What the IDE serves the page's own files from. */
  readonly cspSource: string;
  /** The address of a file of the build, given as `assets/<name>`. */
  readonly addressOf: (file: string) => string;
}

const POLICY = /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/g;
const ASSET = /"\.\/(assets\/[\w.-]+)"/g;

/**
 * The dashboard's built page for a tab of the IDE: its files come from the IDE, and it may
 * connect to nothing, since the extension asks the hub for it (ADR-0054).
 */
export function dashboardPage(html: string, { cspSource, addressOf }: PageSources): string {
  const policy = [
    "default-src 'none'",
    `script-src ${cspSource}`,
    `style-src ${cspSource}`,
    `img-src ${cspSource}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  // A page without its policy or its script would be open, or empty without a word.
  if (html.match(POLICY)?.length !== 1 || html.match(ASSET) === null) {
    throw new Error('the dashboard was not built for the IDE');
  }
  return html
    .replace(POLICY, (_all, before: string, after: string) => `${before}${policy}${after}`)
    .replace(ASSET, (_all, file: string) => `"${addressOf(file)}"`);
}
