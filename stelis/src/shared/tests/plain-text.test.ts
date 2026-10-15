import { describe, expect, test } from "vite-plus/test";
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
    expect(plainText("\x1b]0;claude [working]\x07done")).toBe("done");
  });

  test("drops charset designators and other short escapes", () => {
    expect(plainText("\x1b(Bplain\x1b=text\x1b>")).toBe("plaintext");
  });

  test("drops a string sequence along with its payload", () => {
    expect(plainText("\x1bP+q544e\x1b\\visible")).toBe("visible");
  });

  test("resolves a spinner's carriage-return overwrites to the line's final state", () => {
    expect(plainText("10%\r50%\r100%\n")).toBe("100%\n");
  });

  test("keeps what a shorter overwrite does not reach, as a terminal does", () => {
    expect(plainText("abcdef\rxy")).toBe("xycdef");
  });

  test("keeps a line whose trailing carriage return writes nothing after it", () => {
    expect(plainText("abc\r")).toBe("abc");
  });

  test("keeps tabs, and drops the control characters that are not text", () => {
    expect(plainText("a\tb\x07c\x08")).toBe("a\tbc");
  });

  test("normalises a terminal's newlines", () => {
    expect(plainText("one\r\ntwo\r\n")).toBe("one\ntwo\n");
  });
});
