import { defineHandler } from "stelisjs";
import { SetSidebarOptions } from "../commands/commands.ts";
import { SidebarOptionsChanged } from "../events/events.ts";

export const setSidebarOptions = defineHandler({
  trigger: SetSidebarOptions,
  handler: async ({ payload }, { emit }) => {
    await emit(SidebarOptionsChanged.create(payload));
  },
});
