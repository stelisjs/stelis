import { useEffect, useRef, useState } from "react";
import { useStelisClient } from "stelisjs/react";
import type { Conversation } from "./chat.ts";
import { openBookChat } from "./chat-client.ts";
import type { Copy } from "./i18n.ts";

export function Chat({ conversation, copy, catchingUp, initialDraft = "", recipeTitle = "" }: {
  conversation: Conversation; copy: Copy; catchingUp: boolean; initialDraft?: string; recipeTitle?: string;
}) {
  const client = useStelisClient();
  const [draft, setDraft] = useState(initialDraft);
  const opened = useRef<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [conversation.entries.length]);
  const send = async () => {
    const content = draft.trim();
    if (!content || lock.current || catchingUp) return;
    lock.current = true;
    setSending(true);
    setError(false);
    try {
      const id = conversation.chatId ?? opened.current ?? await openBookChat(client.url);
      opened.current = id;
      const response = await fetch(`${client.url}/api/chats/${encodeURIComponent(id)}/messages`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setDraft("");
    } catch { setError(true); }
    finally { lock.current = false; setSending(false); }
  };
  return <>
    <p className="drawer-intro">{copy.assistantHelp}</p>
    {recipeTitle && <div className="chat-actions">
      <button className="link" onClick={() => setDraft(`${copy.editPrompt} ${recipeTitle}\n`)}>{copy.edit}</button>
      <button className="link" onClick={() => setDraft(`${copy.scanPrompt} ${recipeTitle}`)}>{copy.check}</button>
    </div>}
    <div className="chat-messages" role="log" aria-label={copy.assistant}>
      {conversation.entries.map(entry => <div key={entry.id} className={`chat-bubble ${entry.from}`}>
        <small>{entry.from === "user" ? copy.you : entry.from === "bot" ? copy.assistant : ""}</small>
        {entry.status ? copy[entry.status] : entry.text}
        {entry.status === "toolFailed" && entry.text ? <p className="workflow-reason">{entry.text}</p> : null}
      </div>)}
      <div ref={end} />
    </div>
    <p className="chat-status" role="status">{catchingUp ? copy.loading : conversation.running.length ? copy.thinking : copy.ready}</p>
    {error && <p className="drawer-error" role="alert">{copy.sendFailed}</p>}
    <form className="chat-compose" onSubmit={event => { event.preventDefault(); void send(); }}>
      <textarea autoFocus aria-label={copy.message} placeholder={copy.message} value={draft} disabled={sending}
        onChange={event => setDraft(event.target.value)} rows={3}
        onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
      <button className="action" disabled={sending || catchingUp || !draft.trim()}>{copy.send}</button>
    </form>
  </>;
}
