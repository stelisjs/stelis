import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChatPortalContext } from "./chat-portal.js";
import { chatStyles } from "./generated/chat-styles.js";

export function ChatShadow({
  inline = false,
  children,
}: {
  inline?: boolean;
  children: ReactNode;
}) {
  const inBrowser = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  return inBrowser && <ShadowPortal inline={inline}>{children}</ShadowPortal>;
}

function ShadowPortal({
  inline,
  children,
}: {
  inline: boolean;
  children: ReactNode;
}) {
  const [{ host, target }] = useState(createHost);
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.toggleAttribute("inline", inline);
    (place.current ?? document.body).append(host);
    return () => {
      host.remove();
    };
  }, [host, inline]);
  return (
    <>
      {inline ? <div ref={place} /> : null}
      {createPortal(
        <ChatPortalContext.Provider value={target}>
          {children}
        </ChatPortalContext.Provider>,
        target,
      )}
    </>
  );
}

function neverChanges() {
  return () => {};
}

function createHost() {
  const host = document.createElement("stelis-chat");
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = chatStyles;
  const target = document.createElement("div");
  target.setAttribute("data-stelis-chat-root", "");
  shadow.append(style, target);
  return { host, target };
}
