/** A line longer than this is dropped unread (a huge tool result, not a message we need). */
export const MAX_LINE_CHARS = 1024 * 1024;

/**
 * Joins text chunks into lines (LF or CRLF) with a cap on line length, so untrusted output
 * can never grow memory without bound. Oversized lines are counted and skipped.
 */
export class LineSplitter {
  readonly #onLine: (line: string) => void;
  #buffer = '';
  #skipping = false;
  #dropped = 0;

  constructor(onLine: (line: string) => void) {
    this.#onLine = onLine;
  }

  get dropped(): number {
    return this.#dropped;
  }

  push(chunk: string): void {
    let rest = chunk;
    for (let at = rest.indexOf('\n'); at !== -1; at = rest.indexOf('\n')) {
      this.#emit(this.#buffer + rest.slice(0, at));
      this.#buffer = '';
      rest = rest.slice(at + 1);
    }
    this.#buffer += rest;
    if (this.#buffer.length > MAX_LINE_CHARS) {
      this.#buffer = '';
      this.#skipping = true;
    }
  }

  /** The stream ended: a last line without a newline still counts. */
  end(): void {
    if (this.#buffer !== '' || this.#skipping) this.#emit(this.#buffer);
    this.#buffer = '';
  }

  #emit(raw: string): void {
    if (this.#skipping || raw.length > MAX_LINE_CHARS) {
      this.#skipping = false;
      this.#dropped += 1;
      return;
    }
    this.#onLine(raw.endsWith('\r') ? raw.slice(0, -1) : raw);
  }
}
