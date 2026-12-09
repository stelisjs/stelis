import { expect, test } from "vite-plus/test";
import { textOn } from "../chat-notes.js";

test("a message is written in white on a dark colour and in the chat's text colour on a light one", () => {
  expect(
    [
      "#0f2f5c",
      "#6b4bff",
      "#3aa0ff",
      "#20a85d",
      "#8fbf1c",
      "#c9a832",
      "#ff8a0f",
    ].map(textOn),
  ).toEqual(["#fff", "#fff", "#fff", "#fff", "#fff", "#fff", "#fff"]);
  expect(["#77c6d4", "#43c8ff", "#c99bff", "#ffd9bd"].map(textOn)).toEqual([
    "var(--stelis-chat-text)",
    "var(--stelis-chat-text)",
    "var(--stelis-chat-text)",
    "var(--stelis-chat-text)",
  ]);
});
