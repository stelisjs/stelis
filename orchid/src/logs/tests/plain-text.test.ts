import { describe, expect, test } from "vitest";
import { plainText } from "../plain-text.js";

describe("plainText", () => {
  test("leaves plain output alone", () => {
    expect(plainText("working\nthen done\n")).toBe("working\nthen done\n");
  });

  test("drops colour and dim sequences", () => {
    expect(plainText("\x1b[2m$ claude\x1b[0m\r\n")).toBe("$ claude\n");
    expect(plainText("\x1b[31mfailed\x1b[39;49m")).toBe("failed");
  });

  test("drops cursor movement and erases", () => {
    expect(plainText("a\x1b[2K\x1b[1;5Hb\x1b[?25l")).toBe("ab");
  });

  test("drops a window title, which carries a bracket of its own", () => {
    expect(plainText("\x1b]0;claude — [working]\x07done")).toBe("done");
  });

  test("drops charset designators and other short escapes", () => {
    expect(plainText("\x1b(Bplain\x1b=text\x1b>")).toBe("plaintext");
  });

  test("drops a string sequence along with its payload", () => {
    expect(plainText("\x1bP+q544e\x1b\\visible")).toBe("visible");
  });

  // A spinner is one line rewritten many times; the log should say what it ended
  // up saying, not show every frame.
  test("resolves a carriage-return overwrite to the line's final state", () => {
    expect(plainText("10%\r50%\r100%\n")).toBe("100%\n");
    // What the overwrite does not reach survives underneath it, as on a terminal.
    expect(plainText("abcdef\rxy")).toBe("xycdef");
    // A trailing return moves the cursor and writes nothing, so nothing is lost.
    expect(plainText("abc\r")).toBe("abc");
  });

  test("keeps tabs, and drops the control characters that are not text", () => {
    expect(plainText("a\tb\x07c\x08")).toBe("a\tbc");
  });

  test("normalises a terminal's newlines", () => {
    expect(plainText("one\r\ntwo\r\n")).toBe("one\ntwo\n");
  });
});
