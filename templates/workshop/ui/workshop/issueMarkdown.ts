const NEW_ISSUE_TITLE = "New Issue";
export const NEW_ISSUE_MARKDOWN = `# ${NEW_ISSUE_TITLE}\n`;

const EMPTY_LINE = String.raw`<br\s*\/?>`;
const EDGE_EMPTY_LINES = new RegExp(`^(\\s*${EMPTY_LINE})+|(${EMPTY_LINE}\\s*)+$`, "gi");

const HEADING = /^\s*#[ \t]+([^\n]*)\n?/;

export function issueMarkdown({ title, prompt }: { title: string; prompt: string }): string {
  if (!title && !prompt.trim()) {
    return NEW_ISSUE_MARKDOWN;
  }
  if (!title) {
    return prompt;
  }
  return prompt.trim() ? `# ${title}\n\n${prompt}` : `# ${title}\n`;
}

const edgeless = (text: string) => text.replace(EDGE_EMPTY_LINES, "");

export function parseIssueMarkdown(markdown: string): { title: string; prompt: string } {
  const text = edgeless(markdown);
  const heading = HEADING.exec(text);
  if (!heading) {
    return { title: "", prompt: text };
  }
  return {
    title: heading[1]!.trim(),
    prompt: edgeless(text.slice(heading[0].length)).replace(/^(\r?\n)+/, ""),
  };
}

export function isWritten({ title, prompt }: { title: string; prompt: string }): boolean {
  return Boolean(prompt.trim()) || (title !== "" && title !== NEW_ISSUE_TITLE);
}
