import { describe, expect, test } from "vitest";
import { parseQuestions } from "../ask.js";

describe("parseQuestions", () => {
  test("keys each question by what its answer comes back under", () => {
    expect(parseQuestions(["keep=keep both sides?", "style=tabs or spaces?"])).toEqual({
      keep: "keep both sides?",
      style: "tabs or spaces?",
    });
  });

  test("splits on the first `=`, which a question may contain again", () => {
    expect(parseQuestions(["flag=set NODE_ENV=production?"])).toEqual({
      flag: "set NODE_ENV=production?",
    });
  });

  test("refuses a question with no key, and a key with no question", () => {
    expect(() => parseQuestions(["keep both sides?"])).toThrow('<key>="question"');
    expect(() => parseQuestions(["keep="])).toThrow('<key>="question"');
  });

  // The second would silently replace the first, losing a question the human
  // never sees.
  test("refuses the same key twice", () => {
    expect(() => parseQuestions(["keep=a?", "keep=b?"])).toThrow("more than once");
  });

  test("refuses an ask with nothing to ask", () => {
    expect(() => parseQuestions([])).toThrow("at least one question");
  });
});
