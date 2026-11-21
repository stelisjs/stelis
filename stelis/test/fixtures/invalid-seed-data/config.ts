import { local } from "stelisjs";
export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  seedData: "./seedData.ts",
};
