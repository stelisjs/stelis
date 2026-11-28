import { ChatSidebar, useChatSidebar } from "../../shared/ChatSidebar.tsx";
import { Notices } from "../../shared/Notices.tsx";
import "./chat.css";

export function App() {
  const view = useChatSidebar();
  return (
    <main
      aria-label="Stelis chat"
      className="flex h-dvh flex-col overflow-hidden bg-card"
    >
      <ChatSidebar view={view} />
      <Notices />
    </main>
  );
}
