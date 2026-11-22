import { local } from "stelisjs";
export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  dynamicBotTemplates: [
    { name: "claude", configurable: { model: "string" }, newSession: "true" },
  ],
};
