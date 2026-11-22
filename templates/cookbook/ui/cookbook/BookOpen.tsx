import type { MouseEvent } from "react";
import type { State as Book } from "../../events/projection.ts";
import { Contents, Cover, RecipeSpread } from "./Book.tsx";
import type { Copy } from "./i18n.ts";
import { useCommands } from "./store.ts";

export function BookOpen({
  book,
  current,
  copy,
}: {
  book: Book;
  current: number;
  copy: Copy;
}) {
  const { TurnPage } = useCommands();
  const recipe = book.recipes[current - 2];
  const last = book.recipes.length + 1;
  const turnFromPage = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as Element;
    if (
      target.closest("button, a, input, select, textarea") ||
      window.getSelection()?.toString()
    ) {
      return;
    }
    const page = target.closest(".page");
    if (page?.classList.contains("left") && current > 0) {
      TurnPage({ page: current - 1 });
    }
    if (page?.classList.contains("right") && current < last) {
      TurnPage({ page: current + 1 });
    }
  };
  return (
    <main
      className={`book${current === 0 ? " closed" : ""}`}
      key={current}
      onClick={turnFromPage}
    >
      <button
        className="turn prev"
        disabled={current === 0}
        aria-label={copy.previous}
        onClick={() => TurnPage({ page: current - 1 })}
      />
      {current === 0 ? (
        <Cover recipes={book.recipes} language={book.language} copy={copy} />
      ) : current === 1 ? (
        <Contents recipes={book.recipes} language={book.language} copy={copy} />
      ) : (
        recipe && (
          <RecipeSpread item={recipe} language={book.language} copy={copy} />
        )
      )}
      <button
        className="turn next"
        disabled={current === last}
        aria-label={copy.next}
        onClick={() => TurnPage({ page: current + 1 })}
      />
    </main>
  );
}
