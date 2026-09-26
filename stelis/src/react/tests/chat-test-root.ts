export function chatRoot(): ShadowRoot {
  const root = document.querySelector("stelis-chat")?.shadowRoot;
  if (!root) throw new Error("Chat has not mounted its shadow root.");
  return root;
}
