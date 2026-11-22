const EMPTY_LINE = String.raw`<br\s*\/?>`;
const EDGE_EMPTY_LINES = new RegExp(
  `^(\\s*${EMPTY_LINE})+|(${EMPTY_LINE}\\s*)+$`,
  "gi",
);

export const promptOf = (markdown: string) =>
  markdown.replace(EDGE_EMPTY_LINES, "");
