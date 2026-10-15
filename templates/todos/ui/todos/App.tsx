import { Filter } from "../../events/schema.ts";
import { NewTodo } from "./NewTodo.tsx";
import { TodoItem } from "./TodoItem.tsx";
import { useStore } from "./store.ts";
import "./todos.css";

export function App() {
  const { state, ChangeFilter, DismissError } = useStore();
  const shown = state.todos.filter((todo) =>
    state.filter === "archived"
      ? todo.archived
      : !todo.archived && todo.completed === (state.filter === "completed"),
  );
  return (
    <main className="todos">
      <h1>Todos</h1>
      <NewTodo />
      <nav className="filters">
        {Filter.options.map((filter) => (
          <button
            key={filter}
            aria-pressed={state.filter === filter}
            onClick={() => ChangeFilter({ filter })}
          >
            {filter}
          </button>
        ))}
      </nav>
      {state.error && (
        <p className="error" role="alert">
          {state.error}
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
