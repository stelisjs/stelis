import { defineHandler } from "stelisjs";
import { ReadStudio } from "../commands/commands.ts";
import { catalogue } from "../projections/catalogue.ts";
import { clients } from "../projections/clients.ts";
import { employees } from "../projections/employees.ts";
import { production } from "../projections/production.ts";
import { sales } from "../projections/sales.ts";

export const readStudio = defineHandler({
  trigger: ReadStudio,
  handler: async (_event, { fold }) => ({
    ...(await fold(catalogue)),
    ...(await fold(clients)),
    ...(await fold(sales)),
    ...(await fold(production)),
    ...(await fold(employees)),
  }),
});
