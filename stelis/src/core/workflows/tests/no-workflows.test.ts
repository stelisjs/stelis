import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { local } from "../../config/definitions/api.js";
import { ListWorkflows } from "../../system/commands/stelis-commands.js";
import { dispatch, setupApp } from "../../../testing/index.js";

setupApp(
  { api: local({ db: "postgres://unused" }), events: {}, commands: {} },
  { beforeEach, afterEach },
);

test("lists no workflows when the config has none", async () => {
  expect(await dispatch(ListWorkflows, {})).toEqual({ workflows: [] });
});
