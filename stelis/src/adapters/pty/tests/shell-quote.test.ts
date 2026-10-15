import { describe, expect, test } from "vite-plus/test";
import { shellQuote } from "../shell-quote.js";

describe("shellQuote", () => {
  test("leaves a word a shell would take as-is bare", () => {
    expect(shellQuote("stelis")).toBe("stelis");
    expect(shellQuote("--model=opus")).toBe("--model=opus");
    expect(shellQuote("../the-repo/config.ts")).toBe("../the-repo/config.ts");
  });

  test("quotes anything else, including what a prompt is made of", () => {
    expect(shellQuote("two words")).toBe("'two words'");
    expect(shellQuote("")).toBe("''");
    expect(shellQuote('report with {"line": "…"}')).toBe(`'report with {"line": "…"}'`);
    expect(shellQuote("$HOME `whoami`")).toBe("'$HOME `whoami`'");
    expect(shellQuote("first\nsecond")).toBe("'first\nsecond'");
  });

  test("escapes the single quote it quotes with", () => {
    expect(shellQuote("it's quoted")).toBe(`'it'\\''s quoted'`);
  });
});
