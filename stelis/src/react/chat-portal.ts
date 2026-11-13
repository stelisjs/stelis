import { createContext, useContext } from "react";

export const ChatPortalContext = createContext<HTMLElement | null>(null);

export function useChatPortal() {
  const target = useContext(ChatPortalContext);
  if (!target) {
    throw new Error("Chat popups must render inside ChatShadow.");
  }
  return target;
}

export function useInChatShadow() {
  return useContext(ChatPortalContext) !== null;
}
