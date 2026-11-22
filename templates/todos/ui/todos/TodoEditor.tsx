import type { Todo } from "../../events/projection.ts";
import { useCommands } from "./store.ts";

export function TodoEditor({ todo }: { todo: Todo }) {
  const { todoId } = todo;
  const { CancelEditing, EditTodo } = useCommands();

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
          if (event.key === "Escape") {
            CancelEditing();
          }
        }}
      >
        <input
          name="text"
          defaultValue={todo.text}
          required
          pattern=".*\S.*"
          autoFocus
        />
        <button>Save</button>
        <button type="button" onClick={CancelEditing}>
          Cancel
        </button>
      </form>
    </li>
  );
}
