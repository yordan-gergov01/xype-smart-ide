// Reads what the extension host logged during the smoke run.

/**
 * The expected extensions that did not activate, and those that failed to.
 *
 * @param {string} log
 * @param {readonly string[]} expected
 */
export function activationProblems(log, expected) {
  const lines = log.split(/\r?\n/);
  return expected.flatMap((id) => {
    const mine = lines.filter((line) => line.includes(id));
    if (mine.some((line) => line.includes('[error]'))) return [`${id} failed`];
    return mine.some((line) => line.includes('_doActivateExtension')) ? [] : [`${id} not active`];
  });
}
