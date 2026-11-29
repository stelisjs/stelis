import { useEffect, type CSSProperties } from "react";
import { Chat, useShallow } from "stelisjs/react";
import { scanRecipe } from "../../events/projection.ts";
import type { Language } from "../../events/schema.ts";
import { BookOpen } from "./BookOpen.tsx";
import { Drawer } from "./Drawer.tsx";
import { Pantry } from "./Pantry.tsx";
import { dictionaries } from "./i18n.ts";
import { currentPage, pageCount } from "./state.ts";
import { useCatchingUp, useCommands, useStore } from "./store.ts";
import "./book.css";
import "./controls.css";

export function App() {
  const catchingUp = useCatchingUp();
  const { book, current, count, panel, savingLanguage, languageFailed } =
    useStore(
      useShallow((state) => ({
        book: state.book,
        current: currentPage(state),
        count: pageCount(state),
        panel: state.panel,
        savingLanguage: state.savingLanguage,
        languageFailed: state.languageFailed,
      })),
    );
  const {
    ChooseLanguage,
    ClosePanel,
    OpenChannel,
    OpenPantry,
    ReadLocation,
    TurnPage,
  } = useCommands();
  const copy = dictionaries[book.language];
  const recipe = book.recipes[current - 2];
  useEffect(() => {
    ReadLocation();
    window.addEventListener("hashchange", ReadLocation);
    return () => window.removeEventListener("hashchange", ReadLocation);
  }, [ReadLocation]);
  useEffect(() => {
    document.documentElement.lang = book.language;
    document.title = copy.title;
  }, [book.language, copy.title]);
  useEffect(() => {
    const go = (page: number) =>
      TurnPage({ page: Math.max(0, Math.min(count - 1, page)) });
    const key = (event: KeyboardEvent) => {
      if (
        panel ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.target instanceof Element &&
          event.target.closest(
            event.key === " "
              ? "input, textarea, select, button, a, [contenteditable]"
              : "input, textarea, select, [contenteditable]",
          ))
      ) {
        return;
      }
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
  }, [current, count, panel, TurnPage]);
  const matches = recipe ? scanRecipe(book, recipe.recipe) : [];
  const ready = matches.filter((item) => item.available).length;
  return (
    <div className="desk-surface">
      <nav className="toolbar" aria-label={copy.title}>
        <div className="toolbar-left">
          <button className="quiet" onClick={() => TurnPage({ page: 0 })}>
            {copy.title}
          </button>
          <span className="sep" />
          <button className="quiet" onClick={() => TurnPage({ page: 1 })}>
            {copy.contents}
          </button>
          <button
            className="quiet"
            onClick={() => OpenPantry({ tab: "index" })}
          >
            {copy.index}
          </button>
        </div>
        <div className="toolbar-right">
          <select
            className="language-select"
            aria-label={copy.language}
            value={book.language}
            disabled={catchingUp || savingLanguage}
            onChange={(event) =>
              ChooseLanguage({ language: event.target.value as Language })
            }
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
            onClick={() => TurnPage({ page: current - 1 })}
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
            onClick={() => TurnPage({ page: current + 1 })}
          >
            →
          </button>
        </div>
      </nav>
      {languageFailed && (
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
          <BookOpen book={book} current={current} copy={copy} />
          {recipe && (
            <button
              className="pantry-badge"
              aria-label={copy.recipeCheck}
              title={copy.recipeCheck}
              onClick={() => OpenPantry({ tab: "recipe" })}
              style={
                {
                  "--ready": matches.length ? ready / matches.length : 0,
                } as CSSProperties
              }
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
        <Drawer title={copy.pantry} copy={copy} onClose={ClosePanel}>
          <Pantry book={book} recipe={recipe} copy={copy} />
        </Drawer>
      )}
      <div lang="en">
        <Chat
          dynamicBots
          emptyMessage="Add or edit a recipe, tell me what you have, or ask what you can cook."
          sendError="Could not send. Your message is still here; try again."
          open={panel === "chat"}
          onOpenChange={(open) => (open ? OpenChannel() : ClosePanel())}
        />
      </div>
    </div>
  );
}
