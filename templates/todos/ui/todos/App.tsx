import { useShallow } from "stelisjs/react";
import { Filter } from "../../events/schema.ts";
import { NewTodo } from "./NewTodo.tsx";
import { TodoItem } from "./TodoItem.tsx";
import { useCommands, useStore } from "./store.ts";
import "./todos.css";

export function App() {
  const { todos, filter, error } = useStore(
    useShallow((state) => ({
      todos: state.todos,
      filter: state.filter,
      error: state.error,
    })),
  );
  const { ChangeFilter, DismissError } = useCommands();
  const shown = todos.filter((todo) =>
    filter === "archived"
      ? todo.archived
      : !todo.archived && todo.completed === (filter === "completed"),
  );
  return (
    <main className="todos">
      <h1>Todos</h1>
      <NewTodo />
      <nav className="filters">
        {Filter.options.map((option) => (
          <button
            key={option}
            aria-pressed={filter === option}
            onClick={() => ChangeFilter({ filter: option })}
          >
            {option}
          </button>
        ))}
      </nav>
      {error && (
        <p className="error" role="alert">
          {error}
          <button onClick={DismissError}>Dismiss</button>
        </p>
      )}
      <ul>
        {shown.map((todo) => (
          <TodoItem key={todo.todoId} todo={todo} />
        ))}
      </ul>
      {shown.length === 0 && <p className="empty">Nothing here.</p>}
    </main>
  );
}
