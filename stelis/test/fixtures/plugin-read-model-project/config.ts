import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  definePlugin,
  event,
  query,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";
import { defineReadModel } from "stelisjs/read-model/sqlite";

const Company = z.object({ id: z.string(), name: z.string() });
const CompanySaved = event("catalogue.CompanySaved", Company);
const SaveCompany = command("catalogue.SaveCompany", Company);
const FindCompanies = query("catalogue.FindCompanies", z.object({}), {
  result: z.object({ names: z.array(z.string()) }),
});

const companies = defineReadModel({
  file: process.env.COMPANIES_DB ?? "data/companies.db",
  events: [CompanySaved],
  schema: "create table companies (id text primary key, name text not null)",
  apply(event, db) {
    if (CompanySaved.is(event)) {
      db.query(
        `insert into companies (id, name) values (?, ?)
         on conflict (id) do update set name = excluded.name`,
        [event.payload.id, event.payload.name],
      );
    }
  },
});

const catalogue = definePlugin({
  name: "catalogue",
  events: { CompanySaved },
  commands: { SaveCompany, FindCompanies },
  readModels: { companies },
  handlers: [
    defineHandler({
      trigger: SaveCompany,
      handler: async ({ payload }, { emit }) => {
        await emit(CompanySaved.create(payload));
      },
    }),
    defineHandler({
      trigger: FindCompanies,
      handler: async (_query, { readModel }) => {
        const db = await readModel(companies);
        const rows = db.query<{ name: string }>(
          "select name from companies order by name",
        );
        return { names: rows.map((row) => row.name) };
      },
    }),
  ],
});

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: {},
  plugins: [catalogue],
  handlers: [
    ...channelHandlers,
    executeCliCommandHandler,
    readSessionTitleHandler,
    reopenRunHandler,
    runAgentSessionHandler,
  ],
} satisfies StelisConfig;
