import { cn } from "./ui/utils.js";
import type { ReactNode } from "react";

interface Item {
  text: string;
  lists: List[];
}

interface List {
  type: "list";
  ordered: boolean;
  items: Item[];
}

type Block =
  | List
  | { type: "heading"; level: number; text: string }
  | { type: "code"; text: string }
  | { type: "quote"; text: string }
  | { type: "paragraph"; text: string };

const FENCE = /^\s*```/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const ITEM = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const INLINE =
  /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w/*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\w/*])/g;
const SAFE_LINK = /^(https?:|mailto:|\/|#)/i;

function listFrom(lines: string[], from: number): [List, number] {
  const [, indent = "", ordinal] = ITEM.exec(lines[from]!)!;
  const root: List = {
    type: "list",
    ordered: ordinal !== undefined,
    items: [],
  };
  const open = [{ indent: indent.length, list: root }];
  let at = from;
  for (; at < lines.length; at++) {
    const line = lines[at]!;
    const item = ITEM.exec(line);
    if (item === null) {
      const last = open.at(-1)!.list.items.at(-1);
      if (line.trim() === "") {
        const next = lines.findIndex(
          (each, index) => index > at && each.trim() !== "",
        );
        if (next === -1 || !ITEM.test(lines[next]!)) {
          break;
        }
        at = next - 1;
        continue;
      }
      if (!/^\s/.test(line) || last === undefined) {
        break;
      }
      last.text += `\n${line.trim()}`;
      continue;
    }
    const depth = item[1]!.length;
    while (open.length > 1 && depth < open.at(-1)!.indent) {
      open.pop();
    }
    const parent = open.at(-1)!.list.items.at(-1);
    if (depth > open.at(-1)!.indent && parent !== undefined) {
      const nested: List = {
        type: "list",
        ordered: item[2] !== undefined,
        items: [],
      };
      parent.lists.push(nested);
      open.push({ indent: depth, list: nested });
    }
    open.at(-1)!.list.items.push({ text: item[3]!, lists: [] });
  }
  return [root, at];
}

function blocksOf(text: string): Block[] {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (line.trim() === "") {
      at++;
      continue;
    }
    if (FENCE.test(line)) {
      const end = lines.findIndex(
        (each, index) => index > at && FENCE.test(each),
      );
      const close = end === -1 ? lines.length : end;
      blocks.push({
        type: "code",
        text: lines.slice(at + 1, close).join("\n"),
      });
      at = close + 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({
        type: "heading",
        level: heading[1]!.length,
        text: heading[2]!,
      });
      at++;
      continue;
    }
    if (ITEM.test(line)) {
      const [list, next] = listFrom(lines, at);
      blocks.push(list);
      at = next;
      continue;
    }
    const quoted = QUOTE.test(line);
    const starts = (each: string) =>
      each.trim() === "" ||
      FENCE.test(each) ||
      HEADING.test(each) ||
      ITEM.test(each) ||
      QUOTE.test(each) !== quoted;
    const end = lines.findIndex((each, index) => index > at && starts(each));
    const close = end === -1 ? lines.length : end;
    const body = lines.slice(at, close);
    blocks.push(
      quoted
        ? {
            type: "quote",
            text: body.map((each) => QUOTE.exec(each)![1]).join("\n"),
          }
        : { type: "paragraph", text: body.join("\n") },
    );
    at = close;
  }
  return blocks;
}

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, strong, label, href, emphasis] = match;
    const key = match.index;
    parts.push(text.slice(offset, key));
    offset = key + whole.length;
    if (code !== undefined) {
      parts.push(
        <code
          key={key}
          className="st:rounded st:bg-foreground/10 st:px-[0.35em] st:py-[0.1em] st:font-mono st:text-[0.85em]"
        >
          {code}
        </code>,
      );
    } else if (strong !== undefined) {
      parts.push(<strong key={key}>{inline(strong)}</strong>);
    } else if (emphasis !== undefined) {
      parts.push(<em key={key}>{inline(emphasis)}</em>);
    } else if (href !== undefined && SAFE_LINK.test(href)) {
      parts.push(
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noreferrer"
          className="st:underline st:underline-offset-2"
        >
          {label}
        </a>,
      );
    } else {
      parts.push(whole);
    }
  }
  parts.push(text.slice(offset));
  return parts;
}

function ListView({ list }: { list: List }) {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag
      className={
        list.ordered
          ? "st:m-0 st:grid st:list-decimal st:gap-1 st:pl-5"
          : "st:m-0 st:grid st:list-disc st:gap-1 st:pl-5"
      }
    >
      {list.items.map((item, index) => (
        <li key={index} className="st:whitespace-pre-line">
          {inline(item.text)}
          {item.lists.map((nested, at) => (
            <ListView key={at} list={nested} />
          ))}
        </li>
      ))}
    </Tag>
  );
}

const HEADING_SIZE: Record<number, string> = {
  1: "st:text-[1.25rem]",
  2: "st:text-[1.125rem]",
  3: "st:text-[1rem]",
};

function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case "list":
      return <ListView list={block} />;
    case "heading": {
      const Tag = `h${Math.min(block.level + 2, 6)}` as "h3";
      return (
        <Tag
          className={cn(
            "st:mx-0 st:mt-[0.6rem] st:-mb-[0.15rem] st:leading-[1.3] st:font-semibold st:first:mt-0",
            HEADING_SIZE[block.level] ?? "st:text-[0.875rem]",
          )}
        >
          {inline(block.text)}
        </Tag>
      );
    }
    case "code":
      return (
        <pre className="st:m-0 st:overflow-x-auto st:rounded-lg st:bg-muted st:p-3 st:font-mono st:text-xs">
          <code>{block.text}</code>
        </pre>
      );
    case "quote":
      return (
        <blockquote className="st:m-0 st:border-l-2 st:pl-3 st:whitespace-pre-line st:text-muted-foreground">
          {inline(block.text)}
        </blockquote>
      );
    case "paragraph":
      return (
        <p className="st:m-0 st:whitespace-pre-line">{inline(block.text)}</p>
      );
  }
}

export function ChatMarkdown({
  text,
  className = "st:leading-relaxed",
}: {
  text: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "st:grid st:min-w-0 st:gap-[0.65rem] st:wrap-anywhere",
        className,
      )}
    >
      {blocksOf(text).map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </div>
  );
}

export function markdownFirstLine(text: string): string {
  for (const block of blocksOf(text)) {
    const source =
      block.type === "list" ? (block.items[0]?.text ?? "") : block.text;
    const line = source.split("\n").find((each) => each.trim() !== "");
    if (line !== undefined) {
      return plainInline(line).trim();
    }
  }
  return "";
}

function plainInline(text: string): string {
  return text.replace(
    INLINE,
    (
      whole,
      code: string | undefined,
      strong: string | undefined,
      label: string | undefined,
      _href: string | undefined,
      emphasis: string | undefined,
    ) =>
      code ??
      (strong === undefined ? undefined : plainInline(strong)) ??
      label ??
      (emphasis === undefined ? undefined : plainInline(emphasis)) ??
      whole,
  );
}
