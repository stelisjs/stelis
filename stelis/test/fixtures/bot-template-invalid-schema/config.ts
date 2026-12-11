import { local } from "stelisjs";
export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  botTemplates: [
    { name: "claude", configurable: { model: "string" }, newSession: "true" },
  ],
};
