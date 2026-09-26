import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChatPortalContext } from "./chat-portal.js";
import { chatStyles } from "./generated/chat-styles.js";

/** One style and portal boundary per widget, independent of the host application. */
export function ChatShadow({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const host = document.createElement("stelis-chat");
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = chatStyles;
    const container = document.createElement("div");
    container.setAttribute("data-stelis-chat-root", "");
    shadow.append(style, container);
    document.body.append(host);
    setTarget(container);
    return () => {
      host.remove();
    };
  }, []);
  return (
    target &&
    createPortal(
      <ChatPortalContext.Provider value={target}>{children}</ChatPortalContext.Provider>,
      target,
    )
  );
}
