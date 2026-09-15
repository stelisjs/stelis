import type { State } from "../../events/projection.ts";
import { Contents, Cover, RecipeSpread } from "./Book.tsx";
import type { Copy } from "./i18n.ts";

export function BookOpen({
  state,
  current,
  copy,
  go,
  onOpen,
  onAdd,
}: {
  state: State;
  current: number;
  copy: Copy;
  go(page: number): void;
  onOpen(id: string): void;
  onAdd(): void;
}) {
  const recipe = state.recipes[current - 2];
  return (
    <main className={`book${current === 0 ? " closed" : ""}`} key={current}>
      <button
        className="turn prev"
        disabled={current === 0}
        aria-label={copy.previous}
        onClick={() => go(current - 1)}
      />
      {current === 0 ? (
        <Cover
          recipes={state.recipes}
          language={state.language}
          copy={copy}
          onOpen={onOpen}
          onAdd={onAdd}
        />
      ) : current === 1 ? (
        <Contents
          recipes={state.recipes}
          language={state.language}
          copy={copy}
          onGo={go}
          onChat={onAdd}
        />
      ) : (
        recipe && <RecipeSpread item={recipe} language={state.language} copy={copy} />
      )}
      <button
        className="turn next"
        disabled={current === state.recipes.length + 1}
        aria-label={copy.next}
        onClick={() => go(current + 1)}
      />
    </main>
  );
}
