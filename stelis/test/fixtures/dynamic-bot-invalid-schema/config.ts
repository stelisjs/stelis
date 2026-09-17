export default {
  db: "postgres://localhost/stelis",
  events: {},
  dynamicBotTemplates: [{ name: "claude", configurable: { model: "string" }, newSession: "true" }],
};
