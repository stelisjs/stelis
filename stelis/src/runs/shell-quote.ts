// Turning a value into one word of a shell string. A command is one shell string
// everywhere in stelis, so anything interpolated into one, a rendered prompt or a
// path or a task's input, has to arrive as a single argument whatever is in it.

// Bare where a shell would take the word as-is, single-quoted where it would
// not: a quoted command is read by a human, and `'--watch'` reads as a mistake.
const BARE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

/**
 * `value` as one shell word: bare when it needs no quoting, single-quoted
 * otherwise, with embedded single quotes escaped. The empty string quotes to
 * `''`, which is one empty argument rather than no argument.
 */
export function shellQuote(value: string): string {
  if (value !== "" && BARE_SHELL_WORD.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
