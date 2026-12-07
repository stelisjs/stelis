import { expect, test } from "vite-plus/test";
import { markdownFirstLine } from "../chat-markdown.js";

test.each([
  [
    "**Event sourcing pick of the week**\nThe rest",
    "Event sourcing pick of the week",
  ],
  ["## Findings\n\n- one", "Findings"],
  ["\n\n- *first* item\n- second", "first item"],
  [
    "> quoted `code` and [a link](https://example.com)",
    "quoted code and a link",
  ],
  ["**bold** and *emphasis*", "bold and emphasis"],
  ["```\nnpm test\n```", "npm test"],
  ["2 * 3 = 6", "2 * 3 = 6"],
  ["", ""],
])("the first line of %j as plain text is %j", (markdown, plain) => {
  expect(markdownFirstLine(markdown)).toBe(plain);
});
