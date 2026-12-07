import { expect, test } from "vite-plus/test";
import { defaultBotAvatar } from "../../core/bots/definitions/bot-avatars.js";
import { botAvatar } from "../chat-bot-avatars.js";

test("shows a bot's chosen avatar, or else the one its name picks", () => {
  expect(botAvatar("scout", "sad-pentagon")).toEqual({
    seed: "sad-pentagon 4",
    shape: "pentagon",
    expression: "sad",
  });
  expect(botAvatar("scout")).toEqual(
    botAvatar("scout", defaultBotAvatar("scout")),
  );
});
