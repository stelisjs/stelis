import { defineHandler } from "stelisjs";
import { ReadStudio } from "../commands/commands.ts";
import { catalogue } from "../projections/catalogue.ts";
import { clients } from "../projections/clients.ts";
import { employees } from "../projections/employees.ts";
import { production } from "../projections/production.ts";
import { sales } from "../projections/sales.ts";

export const readStudio = defineHandler({
  trigger: ReadStudio,
  handler: async (_event, { getState }) => ({
    ...(await getState(catalogue)),
    ...(await getState(clients)),
    ...(await getState(sales)),
    ...(await getState(production)),
    ...(await getState(employees)),
  }),
});
