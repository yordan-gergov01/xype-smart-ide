// Reads what the IDE logged and stored during the smoke run.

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

/**
 * What is wrong with the activity bar of a new profile (fork/patches/05-activity-bar.patch).
 *
 * @param {string | undefined} stored the IDE's own record of its icons, in their order
 */
export function activityBarProblems(stored) {
  if (stored === undefined) return ['the activity bar was not stored'];
  /** @type {{ id: string, pinned: boolean }[]} */
  const icons = JSON.parse(stored);
  const debug = icons.find(({ id }) => id === 'workbench.view.debug');
  return [
    ...(icons[0]?.id === 'workbench.view.extension.xype-factory'
      ? []
      : [`first in the activity bar: ${String(icons[0]?.id)}`]),
    ...(debug?.pinned === false ? [] : ['Run and Debug is not hidden']),
  ];
}
