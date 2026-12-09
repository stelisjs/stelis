import { expect, test } from "vite-plus/test";
import { textOn } from "../chat-notes.js";

test("a message is written in white on a dark colour and in the chat's text colour on a light one", () => {
  expect(
    ["#0f2f5c", "#6b4bff", "#8f6bff", "#3aa0ff", "#ff5596", "#20a85d"].map(
      textOn,
    ),
  ).toEqual(["#fff", "#fff", "#fff", "#fff", "#fff", "#fff"]);
  expect(["#c9a832", "#ff8a0f", "#43c8ff", "#ffd9bd"].map(textOn)).toEqual([
    "var(--stelis-chat-text)",
    "var(--stelis-chat-text)",
    "var(--stelis-chat-text)",
    "var(--stelis-chat-text)",
  ]);
});
