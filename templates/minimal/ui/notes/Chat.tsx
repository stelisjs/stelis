import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useProjection, useStelisClient } from "stelisjs/react";
import { BOT, chat, initial } from "./chat.ts";
import "./chat.css";

interface ChatProps {
  // Whether a run still has a terminal on the server to open.
  hasTerminal(taskId: string): boolean;
  onWatch(taskId: string): void;
}

const readKey = (chatId: string) => `notes.chat.read:${chatId}`;

export function Chat({ hasTerminal, onWatch }: ChatProps) {
  const client = useStelisClient();
  const { state, catchingUp } = useProjection(chat, initial);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const messages = useRef<HTMLDivElement>(null);
  // The chat this widget opened itself, until the log's fold catches up to it.
  const [opened, setOpened] = useState<string>();

  const { entries, sessions } = state;
  const chatId = opened ?? state.chatId;
  useEffect(() => {
    if (opened !== undefined && state.chatId === opened) setOpened(undefined);
  }, [opened, state.chatId]);
  const session = sessions.at(-1);
  const thinking = session?.running === true;
  const arrived = entries.filter((entry) => entry.from !== "user").length;

  // How far this browser has read, per chat, so a reload does not re-count.
  const [readVersion, setReadVersion] = useState(0);
  const read = useMemo(
    () => (chatId === undefined ? 0 : Number(localStorage.getItem(readKey(chatId)) ?? 0)),
    [chatId, readVersion],
  );
  useEffect(() => {
    if (!open || chatId === undefined || read >= arrived) return;
    localStorage.setItem(readKey(chatId), String(arrived));
    setReadVersion((version) => version + 1);
  }, [open, arrived, chatId, read]);
  const unread = Math.max(0, arrived - read);

  useEffect(() => {
    if (open) messages.current?.scrollTo({ top: messages.current.scrollHeight });
  }, [open, entries.length, thinking]);

  const request = async <T,>(path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${client.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const json = (await response.json()) as T & { error?: { message: string } };
    if (!response.ok) throw new Error(json.error?.message ?? `${response.status}`);
    return json;
  };

  const failed = (err: unknown) => setError(err instanceof Error ? err.message : String(err));

  const openChat = async () => {
    const created = await request<{ chatId: string }>(`/api/bots/${BOT}/chats`);
    setOpened(created.chatId);
    return created.chatId;
  };

  const send = async () => {
    const content = draft.trim();
    if (content === "" || sending || catchingUp) return;
    setSending(true);
    try {
      const id = chatId ?? (await openChat());
      await request(`/api/chats/${encodeURIComponent(id)}/messages`, { content });
      setDraft("");
      setError(undefined);
    } catch (err) {
      failed(err);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <>
      {open ? (
        <section className="chat-panel" aria-label={`chat with ${BOT}`}>
          <header className="chat-header">
            <span className={`chat-dot${thinking ? " thinking" : ""}`} />
            <div className="chat-title">
              <strong>{BOT}</strong>
              <small>
                {catchingUp ? "loading…" : thinking ? "thinking…" : chatId === undefined ? "new chat" : "idle"}
              </small>
            </div>
            {session !== undefined && hasTerminal(session.taskId) ? (
              <button title="the bot session's terminal" onClick={() => onWatch(session.taskId)}>
                terminal
              </button>
            ) : null}
            <button
              title="start a new chat"
              disabled={chatId === undefined}
              onClick={() => void openChat().catch(failed)}
            >
              new
            </button>
            <button title="close" onClick={() => setOpen(false)}>
              ×
            </button>
          </header>

          <div className="chat-messages" ref={messages}>
            {entries.length === 0 ? (
              <p className="chat-empty">Ask about the notes, or ask for a summary.</p>
            ) : null}
            {entries.map((entry) => (
              <div key={entry.id} className={`chat-bubble ${entry.from}`}>
                {entry.text}
              </div>
            ))}
            {thinking ? (
              <div className="chat-bubble bot chat-typing" aria-label="the bot is working">
                <span />
                <span />
                <span />
              </div>
            ) : null}
          </div>

          {error !== undefined ? <p className="chat-error">{error}</p> : null}

          <form
            className="chat-compose"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              rows={1}
              placeholder="Message the bot…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
            />
            <button type="submit" disabled={sending || catchingUp || draft.trim() === ""}>
              send
            </button>
          </form>
        </section>
      ) : null}

      <button
        className="chat-launcher"
        aria-label={open ? "close chat" : `open chat${unread > 0 ? `, ${unread} unread` : ""}`}
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
          <path
            fill="currentColor"
            d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
          />
        </svg>
        {!open && unread > 0 ? <span className="chat-badge">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
    </>
  );
}
