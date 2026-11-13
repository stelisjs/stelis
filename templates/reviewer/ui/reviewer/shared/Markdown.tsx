import type { ReactNode } from "react";

const LINK = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/;

function inline(text: string): ReactNode[] {
  return text
    .split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g)
    .map((piece, index) => {
      if (piece.startsWith("`") && piece.endsWith("`") && piece.length > 1) {
        return <code key={index}>{piece.slice(1, -1)}</code>;
      }
      const link = LINK.exec(piece);
      if (link) {
        return (
          <a key={index} href={link[2]} target="_blank" rel="noreferrer">
            {link[1]}
          </a>
        );
      }
      if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 3) {
        return <strong key={index}>{piece.slice(2, -2)}</strong>;
      }
      return piece;
    });
}

type Block =
  | { kind: "code"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "paragraph"; text: string };

const LIST_ITEM = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/;

function listBlock(lines: string[], at: number): { block: Block; next: number } {
  const ordered = LIST_ITEM.exec(lines[at]!)![2] !== undefined;
  const items: string[] = [];
  let i = at;
  for (let match = LIST_ITEM.exec(lines[i] ?? ""); match; match = LIST_ITEM.exec(lines[i] ?? "")) {
    items.push(match[3]!);
    i++;
  }
  return { block: { kind: "list", ordered, items }, next: i };
}

function nextBlock(lines: string[], at: number): { block?: Block; next: number } {
  const line = lines[at]!;
  if (line.startsWith("```")) {
    const end = lines.findIndex((candidate, index) => index > at && candidate.startsWith("```"));
    const close = end < 0 ? lines.length : end;
    return {
      block: { kind: "code", text: lines.slice(at + 1, close).join("\n") },
      next: close + 1,
    };
  }
  const heading = /^(#{1,6})\s+(.*)$/.exec(line);
  if (heading) {
    return {
      block: { kind: "heading", level: heading[1]!.length, text: heading[2]! },
      next: at + 1,
    };
  }
  if (LIST_ITEM.test(line)) {
    return listBlock(lines, at);
  }
  if (!line.trim()) {
    return { next: at + 1 };
  }
  let i = at;
  while (
    i < lines.length &&
    lines[i]!.trim() &&
    !/^(```|#{1,6}\s)/.test(lines[i]!) &&
    !LIST_ITEM.test(lines[i]!)
  ) {
    i++;
  }
  return { block: { kind: "paragraph", text: lines.slice(at, i).join(" ") }, next: i };
}

function renderBlock(block: Block, key: number): ReactNode {
  if (block.kind === "code") {
    return (
      <pre key={key}>
        <code>{block.text}</code>
      </pre>
    );
  }
  if (block.kind === "heading") {
    const Heading = `h${Math.min(block.level + 2, 6)}` as "h3";
    return <Heading key={key}>{inline(block.text)}</Heading>;
  }
  if (block.kind === "list") {
    const List = block.ordered ? "ol" : "ul";
    return (
      <List key={key}>
        {block.items.map((item, index) => (
          <li key={index}>{inline(item)}</li>
        ))}
      </List>
    );
  }
  return <p key={key}>{inline(block.text)}</p>;
}

export function Markdown({ text }: { text: string }) {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n");
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const { block, next } = nextBlock(lines, i);
    if (block) {
      blocks.push(block);
    }
    i = next;
  }
  return <div className="markdown">{blocks.map(renderBlock)}</div>;
}
