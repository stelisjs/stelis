import { useCommands } from "./store.ts";

export function NewTodo() {
  const { AddTodo } = useCommands();
  return (
    <form
      className="new-todo"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const text = new FormData(form).get("text") as string;
        AddTodo({ text });
        form.reset();
      }}
    >
      <input
        name="text"
        placeholder="What needs doing?"
        required
        pattern=".*\S.*"
        autoFocus
      />
      <button>Add</button>
    </form>
  );
}
