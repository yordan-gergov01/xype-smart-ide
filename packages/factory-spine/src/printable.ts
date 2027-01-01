/** Everything that shows as nothing, as another space, or as a terminal command. */
const UNSEEN = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * An agent's text made safe to show: control, invisible and unusual space characters
 * (terminal escapes, bidirectional overrides, variation selectors) become visible codes,
 * so the person approves what the file really says. Look-alike letters are not marked.
 */
export function printable(text: string): string {
  return text
    .replaceAll('\r\n', '\n')
    .replace(UNSEEN, (char) =>
      char === ' ' || char === '\n' || char === '\t'
        ? char
        : `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`,
    );
}

/** Some scripts take two columns a character, so half of what an editor surely shows. */
const WIDTH = 80;

/**
 * A text a person has to read whole before they agree to it, `printable` and with nothing out
 * of sight: long gaps are named, and every line fits an editor that does not wrap.
 */
export function readable(text: string): string {
  return printable(text)
    .replaceAll('\t', '    ')
    .replace(/ {20,}/g, (gap) => `<${String(gap.length)} spaces>`)
    .replace(/\n(?: *\n){4,}/g, (gap) => `\n<${String(gap.split('\n').length - 2)} empty lines>\n`)
    .split('\n')
    .map((line) => line.replace(new RegExp(`(.{${String(WIDTH)}})(?=.)`, 'gu'), '$1\n'))
    .join('\n');
}
