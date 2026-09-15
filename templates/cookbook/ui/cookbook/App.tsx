import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { useProjection, useStelisClient } from "stelisjs/react";
import { ChangeLanguage } from "../../commands/commands.ts";
import { cookbook, initial, scanRecipe } from "../../events/projection.ts";
import type { Language } from "../../events/schema.ts";
import { BookOpen } from "./BookOpen.tsx";
import { Chat } from "./Chat.tsx";
import { chat, templateChat, initialChat } from "./chat.ts";
import { Drawer } from "./Drawer.tsx";
import { Pantry } from "./Pantry.tsx";
import { dictionaries, text } from "./i18n.ts";
import "./book.css";
import "./controls.css";

export function App() {
  const { state, catchingUp } = useProjection(cookbook, initial);
  const { state: conversation, catchingUp: chatLoading } = useProjection(chat, initialChat);
  const { state: templateConversation, catchingUp: templateChatLoading } = useProjection(
    templateChat,
    initialChat,
  );
  const client = useStelisClient();
  const copy = dictionaries[state.language];
  const readPage = () => Number(/^#\/(\d+)$/.exec(window.location.hash)?.[1] ?? 0);
  const [page, setPage] = useState(readPage);
  const [panel, setPanel] = useState<"chat" | "pantry">();
  const [pantryTab, setPantryTab] = useState<"pantry" | "index" | "recipe">("pantry");
  const [draft, setDraft] = useState("");
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [languageError, setLanguageError] = useState(false);
  const count = state.recipes.length + 2;
  const current = Math.min(page, count - 1);
  const recipe = state.recipes[current - 2];
  const go = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(count - 1, next));
      window.location.hash = clamped === 0 ? "" : `/${clamped}`;
      setPage(clamped);
    },
    [count],
  );
  useEffect(() => {
    const read = () => setPage(readPage());
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    document.documentElement.lang = state.language;
    document.title = copy.title;
  }, [state.language, copy.title]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        panel ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, button, a, [contenteditable]"))
      )
        return;
      if (["ArrowRight", "PageDown", " "].includes(event.key)) {
        event.preventDefault();
        go(current + 1);
      }
      if (["ArrowLeft", "PageUp"].includes(event.key)) {
        event.preventDefault();
        go(current - 1);
      }
      if (event.key === "Home") {
        event.preventDefault();
        go(0);
      }
      if (event.key === "End") {
        event.preventDefault();
        go(count - 1);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [current, count, go, panel]);
  const openChat = (context = "") => {
    setDraft(context);
    setPanel("chat");
  };
  const openRecipe = (id: string) => {
    go(state.recipes.findIndex((item) => item.recipeId === id) + 2);
    setPanel(undefined);
  };
  const context = recipe ? text(recipe.recipe.title, state.language) : "";
  const changeLanguage = async (language: Language) => {
    if (savingLanguage || catchingUp || language === state.language) return;
    setSavingLanguage(true);
    setLanguageError(false);
    try {
      const outcome = await client.send(ChangeLanguage.create({ language }), { await: true });
      if (outcome.status !== "done") throw new Error("Language change rejected");
    } catch {
      setLanguageError(true);
    } finally {
      setSavingLanguage(false);
    }
  };
  const matches = recipe ? scanRecipe(state, recipe.recipe) : [];
  const ready = matches.filter((item) => item.available).length;
  return (
    <div className="desk-surface">
      <nav className="toolbar" aria-label={copy.title}>
        <div className="toolbar-left">
          <button className="quiet" onClick={() => go(0)}>
            {copy.title}
          </button>
          <span className="sep" />
          <button className="quiet" onClick={() => go(1)}>
            {copy.contents}
          </button>
          <button
            className="quiet"
            onClick={() => {
              setPantryTab("index");
              setPanel("pantry");
            }}
          >
            {copy.index}
          </button>
        </div>
        <div className="toolbar-right">
          <select
            className="language-select"
            aria-label={copy.language}
            value={state.language}
            disabled={catchingUp || savingLanguage}
            onChange={(event) => void changeLanguage(event.target.value as Language)}
          >
            <option value="en" lang="en">
              English
            </option>
            <option value="hr" lang="hr">
              Hrvatski
            </option>
          </select>
          <button
            className="turn-button"
            disabled={current === 0}
            aria-label={copy.previous}
            onClick={() => go(current - 1)}
          >
            ←
          </button>
          <span className="counter muted">
            {current + 1} / {count}
          </span>
          <button
            className="turn-button"
            disabled={current === count - 1}
            aria-label={copy.next}
            onClick={() => go(current + 1)}
          >
            →
          </button>
        </div>
      </nav>
      {languageError && (
        <p className="toolbar-error" role="alert">
          {copy.languageFailed}
        </p>
      )}
      {catchingUp ? (
        <p className="loading-book" role="status">
          {copy.loading}
        </p>
      ) : (
        <div className={`book-area${recipe ? " with-pantry" : ""}`}>
          <BookOpen
            state={state}
            current={current}
            copy={copy}
            go={go}
            onOpen={openRecipe}
            onAdd={() => openChat()}
          />
          {recipe && (
            <button
              className="pantry-badge"
              aria-label={copy.recipeCheck}
              title={copy.recipeCheck}
              onClick={() => {
                setPantryTab("recipe");
                setPanel("pantry");
              }}
              style={{ "--ready": matches.length ? ready / matches.length : 0 } as CSSProperties}
            >
              <span>{copy.pantry}</span>
              <strong>
                {ready} / {matches.length}
              </strong>
            </button>
          )}
        </div>
      )}
      {panel === "pantry" && (
        <Drawer title={copy.pantry} copy={copy} onClose={() => setPanel(undefined)}>
          <Pantry
            initialTab={pantryTab}
            state={state}
            recipe={recipe}
            copy={copy}
            onOpen={openRecipe}
          />
        </Drawer>
      )}
      <Chat
        recipeTitle={context}
        conversation={conversation}
        templateConversation={templateConversation}
        copy={copy}
        catchingUp={chatLoading || templateChatLoading || catchingUp}
        open={panel === "chat"}
        onOpenChange={(open) => setPanel(open ? "chat" : undefined)}
        draft={draft}
        onDraftChange={setDraft}
      />
    </div>
  );
}
