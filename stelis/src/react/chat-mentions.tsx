import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { BotFace, type NoteAuthor } from "./chat-notes.js";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function replaceMentions(
  text: string,
  handles: ReadonlyMap<string, string>,
): string {
  if (handles.size === 0) {
    return text;
  }
  const alternatives = [...handles.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  return text.replace(
    new RegExp(`(^|[^\\w@])@(${alternatives})(?![\\w-])`, "g"),
    (_, before: string, handle: string) => `${before}@${handles.get(handle)}`,
  );
}

function firstOf(pairs: [string, string][]): Map<string, string> {
  const map = new Map<string, string>();
  for (const [key, value] of pairs) {
    if (!map.has(key)) {
      map.set(key, value);
    }
  }
  return map;
}

export function namedMentions(
  text: string,
  bots: readonly NoteAuthor[],
): string {
  return replaceMentions(
    text,
    firstOf(bots.map(({ bot, title }) => [bot, title])),
  );
}

function idMentions(
  text: string,
  bots: readonly NoteAuthor[],
  picked: ReadonlyMap<string, string> = new Map(),
): string {
  return replaceMentions(
    text,
    firstOf([
      ...picked,
      ...bots.map(({ bot, title }): [string, string] => [title, bot]),
    ]),
  );
}

interface MentionQuery {
  start: number;
  end: number;
  query: string;
}

function mentionAt(draft: string, caret: number): MentionQuery | undefined {
  const match = /(^|[^\w@])@([^@\n]*)$/.exec(draft.slice(0, caret));
  if (match === null) {
    return undefined;
  }
  const query = match[2]!;
  return { start: caret - query.length - 1, end: caret, query };
}

function mentionOptions(
  bots: readonly NoteAuthor[],
  query: string,
): NoteAuthor[] {
  const wanted = query.toLowerCase();
  return bots.filter(({ bot, title }) => {
    const name = title.toLowerCase();
    return (
      name.startsWith(wanted) ||
      name.includes(` ${wanted}`) ||
      bot.toLowerCase().startsWith(wanted)
    );
  });
}

export function useMentions({
  draft,
  setDraft,
  textarea,
  bots,
}: {
  draft: string;
  setDraft: (draft: string) => void;
  textarea: RefObject<HTMLTextAreaElement | null>;
  bots: readonly NoteAuthor[];
}) {
  const listId = useId();
  const [caret, setCaret] = useState(draft.length);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<number>();
  const [active, setActive] = useState({ key: "", index: 0 });
  const picked = useRef(new Map<string, string>());
  const placeCaret = useRef<number>(undefined);

  useEffect(() => {
    const at = placeCaret.current;
    if (at !== undefined) {
      placeCaret.current = undefined;
      textarea.current?.setSelectionRange(at, at);
    }
  }, [draft, textarea]);

  const at =
    bots.length === 0 || !focused
      ? undefined
      : mentionAt(draft, Math.min(caret, draft.length));
  const options =
    at === undefined || at.start === dismissed
      ? []
      : mentionOptions(bots, at.query);
  const key = at === undefined ? "" : `${at.start}:${at.query}`;
  const index =
    active.key === key ? Math.min(active.index, options.length - 1) : 0;

  const insert = (bot: NoteAuthor, from: number, to: number, before = "") => {
    const text = `${before}@${bot.title} `;
    picked.current.set(bot.title, bot.bot);
    placeCaret.current = from + text.length;
    setCaret(from + text.length);
    setDraft(draft.slice(0, from) + text + draft.slice(to));
    textarea.current?.focus();
  };

  const pick = (bot: NoteAuthor) => {
    if (at !== undefined) {
      insert(bot, at.start, at.end);
    }
  };

  return {
    list: {
      id: listId,
      options,
      active: index,
      onPick: pick,
      onHover: (hovered: number) => setActive({ key, index: hovered }),
    },
    textarea: {
      ...(options.length === 0
        ? {}
        : {
            "aria-autocomplete": "list" as const,
            "aria-controls": listId,
            "aria-activedescendant": `${listId}-${index}`,
          }),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
      onSelect: () => setCaret(textarea.current?.selectionStart ?? 0),
    },
    change(value: string, at: number) {
      setCaret(at);
      if (
        dismissed !== undefined &&
        mentionAt(value, at)?.start !== dismissed
      ) {
        setDismissed(undefined);
      }
      setDraft(value);
    },
    mention(bot: NoteAuthor) {
      const before = draft === "" || /\s$/.test(draft) ? "" : " ";
      insert(bot, draft.length, draft.length, before);
    },
    keyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
      if (options.length === 0 || event.nativeEvent.isComposing) {
        return false;
      }
      const step = (by: number) =>
        setActive({
          key,
          index: (index + by + options.length) % options.length,
        });
      switch (event.key) {
        case "ArrowDown":
          step(1);
          break;
        case "ArrowUp":
          step(-1);
          break;
        case "Enter":
        case "Tab":
          if (event.shiftKey) {
            return false;
          }
          pick(options[index]!);
          break;
        case "Escape":
          setDismissed(at!.start);
          event.stopPropagation();
          break;
        default:
          return false;
      }
      event.preventDefault();
      return true;
    },
    resolve: (content: string) => idMentions(content, bots, picked.current),
    clear: () => picked.current.clear(),
  };
}

export function MentionList({
  id,
  label,
  options,
  active,
  onPick,
  onHover,
}: {
  id: string;
  label: string;
  options: readonly NoteAuthor[];
  active: number;
  onPick(bot: NoteAuthor): void;
  onHover(index: number): void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  if (options.length === 0) {
    return null;
  }
  return (
    <ul
      ref={list}
      id={id}
      role="listbox"
      aria-label={label}
      className="stelis-chat-mentions"
    >
      {options.map((bot, index) => (
        <li
          key={bot.bot}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === active}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => {
            if (index !== active) {
              onHover(index);
            }
          }}
          onClick={() => onPick(bot)}
        >
          <BotFace bot={bot.bot} avatar={bot.avatar} />
          <span>{bot.title}</span>
        </li>
      ))}
    </ul>
  );
}
