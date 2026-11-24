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
  fill = false,
  children,
}: {
  inline?: boolean;
  fill?: boolean;
  children: ReactNode;
}) {
  const inBrowser = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
  return (
    inBrowser && (
      <ShadowPortal inline={inline || fill} fill={fill}>
        {children}
      </ShadowPortal>
    )
  );
}

function ShadowPortal({
  inline,
  fill,
  children,
}: {
  inline: boolean;
  fill: boolean;
  children: ReactNode;
}) {
  const [{ host, target }] = useState(createHost);
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    host.toggleAttribute("inline", inline);
    host.toggleAttribute("fill", fill);
    (place.current ?? document.body).append(host);
    return () => {
      host.remove();
    };
  }, [host, inline, fill]);
  return (
    <>
      {inline ? <div ref={place} style={fill ? FILL : undefined} /> : null}
      {createPortal(
        <ChatPortalContext.Provider value={target}>
          {children}
        </ChatPortalContext.Provider>,
        target,
      )}
    </>
  );
}

const FILL = { height: "100%", minHeight: 0 };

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
