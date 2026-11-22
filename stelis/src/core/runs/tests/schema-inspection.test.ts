import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { inspectInputSchema } from "../services/schema-inspection.js";

describe("inspectInputSchema", () => {
  test("preserves presets, descriptions, and defaults in input mode", () => {
    const inspected = inspectInputSchema(
      z.object({
        email: z.email().describe("Where to send the report"),
        format: z.enum(["text", "json"]).default("text"),
      }),
    );

    expect(inspected).toMatchObject({
      exact: true,
      limitations: [],
      schema: {
        type: "object",
        properties: {
          email: {
            type: "string",
            format: "email",
            description: "Where to send the report",
          },
          format: { type: "string", enum: ["text", "json"], default: "text" },
        },
        required: ["email"],
      },
    });
  });

  test("reports coercions and custom refinements as conversion limitations", () => {
    const inspected = inspectInputSchema(
      z
        .object({ count: z.coerce.number() })
        .refine(({ count }) => count % 2 === 0, "count must be even"),
    );

    expect(inspected.exact).toBe(false);
    expect(inspected.schema).toMatchObject({
      type: "object",
      properties: { count: { type: "number" } },
    });
    expect(inspected.limitations).toEqual(
      expect.arrayContaining([
        expect.stringContaining("uses coercion"),
        expect.stringContaining("custom refinement"),
      ]),
    );
  });

  test("marks unrepresentable nodes instead of claiming an empty schema is exact", () => {
    const inspected = inspectInputSchema(z.object({ createdAt: z.date() }));

    expect(inspected.exact).toBe(false);
    expect(inspected.schema).toMatchObject({ properties: { createdAt: {} } });
    expect(inspected.limitations.join("\n")).toContain('Zod type "date"');
  });

  test("marks catch values and preprocessing as input conversion limitations", () => {
    const caught = inspectInputSchema(
      z.object({ value: z.string().catch("fallback") }),
    );
    const preprocessed = inspectInputSchema(
      z.object({ value: z.preprocess((value) => String(value), z.string()) }),
    );

    expect(caught.schema).toMatchObject({
      properties: { value: { type: "string" } },
    });
    expect(caught.exact).toBe(false);
    expect(caught.limitations.join("\n")).toContain("catch fallback");

    expect(preprocessed.schema).toMatchObject({
      properties: { value: { type: "string" } },
    });
    expect(preprocessed.exact).toBe(false);
    expect(preprocessed.limitations.join("\n")).toContain(
      "preprocessing transform",
    );
  });
});
