import { memo } from "react";
import type { Todo } from "../../events/projection.ts";
import { useCommands, useStore } from "./store.ts";
import { TodoEditor } from "./TodoEditor.tsx";

export const TodoItem = memo(function TodoItem({ todo }: { todo: Todo }) {
  const { todoId } = todo;
  const editing = useStore((state) => state.editing === todoId);
  const { ArchiveTodo, CompleteTodo, ReopenTodo, StartEditing } = useCommands();

  if (editing) {
    return <TodoEditor todo={todo} />;
  }

  return (
    <li className={todo.completed ? "completed" : undefined}>
      <input
        type="checkbox"
        aria-label={todo.completed ? "Reopen" : "Complete"}
        checked={todo.completed}
        disabled={todo.archived}
        onChange={() =>
          todo.completed ? ReopenTodo({ todoId }) : CompleteTodo({ todoId })
        }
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
});
