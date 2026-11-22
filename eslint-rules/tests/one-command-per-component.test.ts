import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";
import rule from "../one-command-per-component.js";

RuleTester.describe = describe;
RuleTester.it = it;

const filename = "/app/ui/todos/App.tsx";
const tsx = (code: string) => ({ filename, code });

new RuleTester().run("one-command-per-component", rule, {
  valid: [
    tsx(`
      function Add() {
        const { AddTodo } = useCommands();
        return <button disabled={AddTodo.isInFlight} onClick={() => AddTodo({ text: "x" })} />;
      }
    `),
    tsx(`
      function Rows({ todos }) {
        const { ArchiveTodo } = useCommands();
        return todos.map((todo) => <button key={todo.id} onClick={() => ArchiveTodo(todo)} />);
      }
    `),
    tsx(`
      function Rows({ todos }) {
        const { ArchiveTodo, CompleteTodo } = useCommands();
        return (
          <>
            <button onClick={() => ArchiveTodo(todos[0])} />
            <button onClick={() => CompleteTodo(todos[0])} />
          </>
        );
      }
    `),
    tsx(`
      function Rows({ todos }) {
        const { ArchiveTodo } = useCommands();
        return (
          <ol>
            {todos.map((todo) => <Row key={todo.id} todo={todo} />)}
            <button disabled={ArchiveTodo.isIdle} onClick={() => ArchiveTodo(todos[0])} />
          </ol>
        );
      }
      function Row({ todo }) {
        const { ArchiveTodo } = store.useCommands();
        return <button disabled={ArchiveTodo.isInFlight} onClick={() => ArchiveTodo(todo)} />;
      }
    `),
    tsx(`
      function Close() {
        const { CloseView } = useCommands();
        return <button disabled={CloseView.isInFlight} onClick={CloseView} />;
      }
    `),
  ],
  invalid: [
    {
      ...tsx(`
        function Rows({ todos }) {
          const { ArchiveTodo } = useCommands();
          return todos.map((todo) => (
            <button key={todo.id} disabled={ArchiveTodo.isInFlight} onClick={() => ArchiveTodo(todo)} />
          ));
        }
      `),
      errors: [
        {
          messageId: "looped",
          data: { name: "ArchiveTodo", flag: "isInFlight", count: "1" },
        },
      ],
    },
    {
      ...tsx(`
        function Rows({ todos }) {
          const { ArchiveTodo } = useCommands();
          const busy = ArchiveTodo.isInFlight;
          for (const todo of todos) render(<button disabled={busy} onClick={() => ArchiveTodo(todo)} />);
        }
      `),
      errors: [{ messageId: "looped" }],
    },
    {
      ...tsx(`
        function Next({ issue }) {
          const { RunStage } = useCommands();
          return (
            <>
              <button disabled={RunStage.isInFlight} onClick={() => RunStage({ stage: "lint" })} />
              <button disabled={RunStage.isInFlight} onClick={() => RunStage({ stage: "test" })} />
            </>
          );
        }
      `),
      errors: [
        {
          messageId: "multipleCalls",
          data: { name: "RunStage", flag: "isInFlight", count: "2" },
        },
      ],
    },
    {
      ...tsx(`
        function Status() {
          const { AddTodo } = useCommands();
          return <p>{AddTodo.isIdle ? "idle" : "busy"}</p>;
        }
      `),
      errors: [
        {
          messageId: "neverCalled",
          data: { name: "AddTodo", flag: "isIdle", count: "0" },
        },
      ],
    },
  ],
});
