// The old name, "XYPE IDE" (ADR-0063), and where it may still be written.

/** The folders the installer moves, by the environment variable they are in. */
export const RENAMED_FOLDERS = [
  { base: 'APPDATA', from: 'XYPE IDE', to: 'nameShort' },
  { base: 'USERPROFILE', from: '.xype-ide', to: 'dataFolderName' },
  { base: 'USERPROFILE', from: '.xype-ide-shared', to: 'sharedDataFolderName' },
];

const OLD_NAME = /xype[ _.-]?(smart[ _-]?)?ide(?![a-z])/i;

// Files that must name the old program: decisions and plans are history, the rest replaces it.
const EXCEPTIONS = [
  /^docs\/adr\//,
  /^fork\/README\.md$/,
  /^docs\/plan\.md$/,
  /^docs\/runbooks\/ide-build\.md$/,
  /^\.claude\/specs\//,
  /^fork\/patches\/06-renamed\.patch$/,
  /^fork\/scripts\/(renamed|upgrade-check|fork\.test)\.mjs$/,
];

// The repository's address keeps the old name until its owner renames it on GitHub.
const REPOSITORY = /yordan-gergov01\/xype-smart-ide/g;

/**
 * The places outside the exceptions that still use the old name.
 *
 * @param {ReadonlyMap<string, string>} files texts by repository path
 */
export function oldNameUses(files) {
  return [...files]
    .filter(([file]) => !EXCEPTIONS.some((exception) => exception.test(file)))
    .flatMap(([file, text]) =>
      text
        .replaceAll(REPOSITORY, '')
        .split('\n')
        .flatMap((line, index) => (OLD_NAME.test(line) ? [`${file}:${String(index + 1)}`] : [])),
    );
}
