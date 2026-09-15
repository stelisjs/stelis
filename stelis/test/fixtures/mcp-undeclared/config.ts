import { z } from "zod";
import { command } from "stelisjs";
const Read = command("Read", z.object({}));
export default { db: "postgres://localhost/stelis", events: {}, mcp: { tools: [Read] } };
