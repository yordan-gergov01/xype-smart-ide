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
