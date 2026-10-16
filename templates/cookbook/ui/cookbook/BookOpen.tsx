import type { State as Book } from "../../events/projection.ts";
import { Contents, Cover, RecipeSpread } from "./Book.tsx";
import type { Copy } from "./i18n.ts";
import { useCommands } from "./store.ts";

export function BookOpen({ book, current, copy }: { book: Book; current: number; copy: Copy }) {
  const { TurnPage } = useCommands();
  const recipe = book.recipes[current - 2];
  return (
    <main className={`book${current === 0 ? " closed" : ""}`} key={current}>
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
        recipe && <RecipeSpread item={recipe} language={book.language} copy={copy} />
      )}
      <button
        className="turn next"
        disabled={current === book.recipes.length + 1}
        aria-label={copy.next}
        onClick={() => TurnPage({ page: current + 1 })}
      />
    </main>
  );
}
