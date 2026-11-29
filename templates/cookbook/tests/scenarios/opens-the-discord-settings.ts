import { ShowChat } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { OpenChannel } from "../../commands/commands.ts";
import type { State } from "../../ui/cookbook/state.ts";

export default {
  description: "opens the chat on the Discord plugin's settings",
  when: [
    OpenChannel.create({}),
    ShowChat.create({ screen: "settings", plugin: "discord" }),
  ],
  expectUiState: { panel: "chat" },
} satisfies Scenario<State>;
