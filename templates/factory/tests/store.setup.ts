import { ResetChannelSession, SendChannelMessage } from "stelisjs/events";
import type { UiStore } from "stelisjs/testing";
import { store } from "../ui/factory/store.ts";
import { setupFactory } from "./app.ts";

const chatCommands = new Map<
  string,
  typeof SendChannelMessage | typeof ResetChannelSession
>([SendChannelMessage, ResetChannelSession].map((def) => [def.name, def]));

const withChat: UiStore = {
  open(client) {
    const opened = store.open(client);
    return {
      ...opened,
      commands: [...opened.commands, ...chatCommands.keys()],
      async dispatch(type, payload) {
        const def = chatCommands.get(type);
        if (def === undefined) {
          return await opened.dispatch(type, payload);
        }
        const { command, handled } = await client.send(
          def.create(payload as never),
          { await: false },
        );
        return { commandId: command.id, handled };
      },
    };
  },
};

setupFactory({ store: withChat });
