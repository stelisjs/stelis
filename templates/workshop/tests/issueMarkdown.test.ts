import { describe, expect, it } from "vitest";
import {
  isWritten,
  issueMarkdown,
  NEW_ISSUE_MARKDOWN,
  parseIssueMarkdown,
} from "../ui/workshop/issueMarkdown.ts";

describe("issue markdown", () => {
  it("starts a blank issue from the default title", () => {
    expect(issueMarkdown({ title: "", prompt: "" })).toBe("# New Issue\n");
    expect(parseIssueMarkdown(NEW_ISSUE_MARKDOWN)).toEqual({ title: "New Issue", prompt: "" });
  });

  it("drops the empty paragraphs the editor writes as line breaks at either end", () => {
    expect(parseIssueMarkdown("# New Issue\n\n<br />\n")).toEqual({
      title: "New Issue",
      prompt: "",
    });
    expect(parseIssueMarkdown("# Add login\n\n<br />\n\nUsers sign in.\n\n<br />\n")).toEqual({
      title: "Add login",
      prompt: "Users sign in.\n\n",
    });
  });

  it("reads a heading that follows an empty paragraph at the start", () => {
    expect(parseIssueMarkdown("<br />\n\n# Add login\n\nUsers sign in.")).toEqual({
      title: "Add login",
      prompt: "Users sign in.",
    });
  });

  it("does not count the untouched default title as a written issue", () => {
    expect(isWritten(parseIssueMarkdown(NEW_ISSUE_MARKDOWN))).toBe(false);
    expect(isWritten({ title: "New Issue", prompt: "Do it." })).toBe(true);
    expect(isWritten({ title: "Add login", prompt: "" })).toBe(true);
  });

  it("takes the first heading as the title and the rest as the description", () => {
    expect(parseIssueMarkdown("# Add login\n\nUsers sign in.\n\n## Notes\nSSO.")).toEqual({
      title: "Add login",
      prompt: "Users sign in.\n\n## Notes\nSSO.",
    });
  });

  it("leaves the title empty when the text does not open with a heading", () => {
    expect(parseIssueMarkdown("Users sign in.\n\n# Later")).toEqual({
      title: "",
      prompt: "Users sign in.\n\n# Later",
    });
  });

  it("round-trips a written issue", () => {
    const written = { title: "Add login", prompt: "Users sign in." };
    expect(parseIssueMarkdown(issueMarkdown(written))).toEqual(written);
    expect(parseIssueMarkdown(issueMarkdown({ title: "", prompt: "Only text." }))).toEqual({
      title: "",
      prompt: "Only text.",
    });
    expect(parseIssueMarkdown(issueMarkdown({ title: "Only title", prompt: "" }))).toEqual({
      title: "Only title",
      prompt: "",
    });
  });
});
