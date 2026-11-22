const BARE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

/**
 * `value` as one shell word: bare when it needs no quoting, single-quoted
 * otherwise, with embedded single quotes escaped. The empty string quotes to
 * `''`, which is one empty argument rather than no argument.
 */
export function shellQuote(value: string): string {
  if (value !== "" && BARE_SHELL_WORD.test(value)) {
    return value;
  }
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export type ShellValue = string | number | readonly (string | number)[];

/**
 * A command line from a template: the literal parts are shell as written, each
 * `${value}` becomes one quoted word, and an array becomes one word per element.
 */
export function sh(
  strings: TemplateStringsArray,
  ...values: ShellValue[]
): string {
  const word = (value: string | number) => shellQuote(String(value));
  return strings.reduce((line, part, i) => {
    const value = values[i - 1]!;
    return `${line}${Array.isArray(value) ? value.map(word).join(" ") : word(value as string | number)}${part}`;
  });
}
