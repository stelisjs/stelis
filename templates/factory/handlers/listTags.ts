import { defineHandler } from "stelisjs";
import { ListTags } from "../commands/commands.ts";
import { issues, tagsInUse } from "../projections/issues.ts";

export default defineHandler({
  trigger: ListTags,
  handler: async (_, { getState }) => {
    const state = await getState(issues);
    return { tags: tagsInUse(state.issues) };
  },
});
