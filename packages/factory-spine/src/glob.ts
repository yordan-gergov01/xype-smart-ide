/**
 * Glob matching for risk rules, without regular expressions: `**` as a whole segment
 * matches any number of segments, `*` any run of characters within a segment, `?` one
 * character. Unlike shell globs, `*` and `**` also match names that start with a dot, so
 * `.devcontainer/Dockerfile` cannot slip past a rule. Both matchers work in time
 * proportional to the product of the lengths, so no glob or path can stall the spine.
 * Callers lowercase both sides and use `/` separators.
 */

/** One segment against one glob segment: greedy with a single fallback point. */
function segmentMatches(glob: string, name: string): boolean {
  let g = 0;
  let n = 0;
  let star = -1;
  let resume = 0;
  while (n < name.length) {
    if (g < glob.length && (glob[g] === '?' || glob[g] === name[n])) {
      g += 1;
      n += 1;
    } else if (g < glob.length && glob[g] === '*') {
      star = g;
      resume = n;
      g += 1;
    } else if (star !== -1) {
      g = star + 1;
      resume += 1;
      n = resume;
    } else {
      return false;
    }
  }
  while (g < glob.length && glob[g] === '*') g += 1;
  return g === glob.length;
}

/** A compiled glob: call it with a lowercase `/` path. */
export type GlobMatcher = (path: string) => boolean;

export function compileGlob(glob: string): GlobMatcher {
  // Runs of `**` mean the same as one, and collapsing them keeps the table small.
  const parts = glob.split('/').filter((part, i, all) => !(part === '**' && all[i - 1] === '**'));
  return (path) => {
    const names = path.split('/');
    // reach[j]: the glob so far can end right before name j.
    let reach = names.map((_, j) => j === 0);
    reach.push(names.length === 0);
    for (const part of parts) {
      const next = new Array<boolean>(names.length + 1).fill(false);
      for (let j = 0; j <= names.length; j += 1) {
        if (!reach[j]) continue;
        if (part === '**') {
          for (let k = j; k <= names.length; k += 1) next[k] = true;
          break;
        }
        const name = names[j];
        if (name !== undefined && segmentMatches(part, name)) next[j + 1] = true;
      }
      reach = next;
    }
    return reach[names.length] === true;
  };
}
