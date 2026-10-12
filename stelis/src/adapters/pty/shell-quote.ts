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
