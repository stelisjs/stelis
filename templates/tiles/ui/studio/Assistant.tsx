import { useEffect, useState } from "react";
import { Chat, useStelisClient } from "stelisjs/react";
import { assistantBot, CHAT_LABELS } from "./chat.ts";
import { useStore } from "./store.ts";

const suggestions = [
  { label: "Podaci klijenta", content: "Promijeni e-mail adresu za " },
  { label: "Inventura", content: "Prebrojali smo skladište: " },
  { label: "Cijene", content: "Podigni cijenu za " },
];

function useCatchingUp(): boolean {
  const client = useStelisClient();
  const [catchingUp, setCatchingUp] = useState(true);
  useEffect(
    () => client.subscribe((snapshot) => setCatchingUp(snapshot.catchingUp)),
    [client],
  );
  return catchingUp;
}

export function Assistant() {
  const chat = useStore((state) => state.chat);
  const catchingUp = useCatchingUp();
  return (
    <Chat
      {...assistantBot(chat)}
      catchingUp={catchingUp}
      suggestions={suggestions}
      labels={CHAT_LABELS}
      emptyMessage="Zatražite izmjenu klijenata, zaliha, pločica, ponuda ili proizvodnje, ili pitajte nešto o evidenciji."
    />
  );
}
