import type { Todo } from "../../events/projection.ts";
import { useStore } from "./store.ts";

export function TodoItem({ todo }: { todo: Todo }) {
  const { state, ArchiveTodo, CancelEditing, CompleteTodo, EditTodo, ReopenTodo, StartEditing } =
    useStore();
  const { todoId } = todo;

  if (state.editing === todoId) {
    return (
      <li>
        <form
          className="edit-todo"
          onSubmit={(event) => {
            event.preventDefault();
            const text = new FormData(event.currentTarget).get("text") as string;
            EditTodo({ todoId, text });
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") CancelEditing();
          }}
        >
          <input name="text" defaultValue={todo.text} required pattern=".*\S.*" autoFocus />
          <button>Save</button>
          <button type="button" onClick={CancelEditing}>
            Cancel
          </button>
        </form>
      </li>
    );
  }

  return (
    <li className={todo.completed ? "completed" : undefined}>
      <input
        type="checkbox"
        aria-label={todo.completed ? "Reopen" : "Complete"}
        checked={todo.completed}
        disabled={todo.archived}
        onChange={() => (todo.completed ? ReopenTodo({ todoId }) : CompleteTodo({ todoId }))}
      />
      <span className="text">{todo.text}</span>
      {!todo.archived && (
        <>
          <button onClick={() => StartEditing({ todoId })}>Edit</button>
          <button onClick={() => ArchiveTodo({ todoId })}>Archive</button>
        </>
      )}
    </li>
  );
}
