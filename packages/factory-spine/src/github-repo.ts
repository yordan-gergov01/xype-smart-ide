const GITHUB_REMOTE =
  /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

/** `owner/name` of a github.com remote URL, or undefined for any other host or shape. */
export function githubRepo(remote: string): string | undefined {
  const match = GITHUB_REMOTE.exec(remote.trim());
  const [, owner, name] = match ?? [];
  if (owner === undefined || name === undefined || /^\.+$/.test(name)) return undefined;
  return `${owner}/${name}`;
}
