import { z } from "zod";
import { reason } from "../../../shared/reason.js";

export type JsonSchema = Record<string, unknown>;

export interface SchemaInspection {
  schema: JsonSchema;
  exact: boolean;
  limitations: string[];
}

export function inspectInputSchema(schema: z.ZodType): SchemaInspection {
  const limitations = new Set<string>();
  try {
    const converted = z.toJSONSchema(schema, {
      io: "input",
      unrepresentable: "any",
      override: ({ zodSchema, path }) => {
        const def = zodDef(zodSchema);
        const at = jsonPath(path);

        if (def.coerce === true) {
          limitations.add(
            `${at} uses coercion. The JSON Schema describes the canonical input type, while runtime validation may accept other values.`,
          );
        }

        if (def.type === "custom" || hasCustomCheck(def)) {
          limitations.add(
            `${at} has a custom refinement that JSON Schema cannot express.`,
          );
        }

        if (def.type === "catch") {
          limitations.add(
            `${at} has a catch fallback. Runtime validation can accept values that the JSON Schema rejects.`,
          );
        }

        if (def.type === "pipe" && zodDef(def.in).type === "transform") {
          limitations.add(
            `${at} has a preprocessing transform. Runtime validation can accept values that the JSON Schema rejects.`,
          );
        }

        if (UNREPRESENTABLE_TYPES.has(String(def.type))) {
          limitations.add(
            `${at} uses Zod type "${String(def.type)}", which is represented as an unconstrained JSON Schema node.`,
          );
        }
      },
    }) as JsonSchema;

    return {
      schema: converted,
      exact: limitations.size === 0,
      limitations: [...limitations],
    };
  } catch (error) {
    return {
      schema: {},
      exact: false,
      limitations: [
        `Zod could not convert this contract to JSON Schema. ${reason(error)}. Runtime validation remains authoritative.`,
      ],
    };
  }
}

const UNREPRESENTABLE_TYPES = new Set([
  "bigint",
  "custom",
  "date",
  "file",
  "map",
  "nan",
  "never",
  "set",
  "symbol",
  "transform",
  "undefined",
  "void",
]);

function zodDef(schema: unknown): Record<string, unknown> {
  return (
    (schema as { _zod?: { def?: Record<string, unknown> } })._zod?.def ?? {}
  );
}

function hasCustomCheck(def: Record<string, unknown>): boolean {
  const checks = Array.isArray(def.checks) ? def.checks : [];
  return checks.some((check) => {
    const checkDef = zodDef(check);
    return checkDef.type === "custom" || checkDef.check === "custom";
  });
}

function jsonPath(path: readonly (string | number)[]): string {
  if (path.length === 0) {
    return "$";
  }
  return `$${path.map((part) => (typeof part === "number" ? `[${part}]` : `.${part}`)).join("")}`;
}
