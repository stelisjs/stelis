import { shellQuote, type Execute } from "stelisjs";
import { z } from "zod";
import { IngredientId } from "../events/schema.ts";
import { workerInstructions } from "../prompts/workflow.ts";

const claude = 'claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "Read,WebSearch,WebFetch,mcp__stelis" --permission-mode dontAsk';
export const IngredientImageResult = z.object({
  images: z.array(z.object({
    id: IngredientId,
    image: z.url().regex(/^https?:\/\//),
    source: z.url().regex(/^https?:\/\//),
  })),
});

export async function findIngredientImages(execute: Execute, ingredients: { id: string; name: string }[]) {
  const data = JSON.stringify({ ingredients });
  const prompt = (taskId: string) => `Find one photo for each ingredient below; the cookbook has none for them yet.
Use WebSearch and WebFetch. Favor clean, well-lit stock photos of the ingredient by itself on a
plain or lightly textured background, matching the style and quality of the cookbook's existing
recipe photos: no hands, plates, packaging text or watermarks. Verify each URL opens directly as
an image, not a search results or listing page. Skip an ingredient you cannot confidently picture
this way rather than attaching a poor match.

${workerInstructions(taskId)}
Return only ingredients you found a photo for, keyed by their supplied id.

Ingredients:
${data}`;

  const found = await execute({
    command: ({ taskId }) => `${claude} --session-id ${taskId} -p ${shellQuote(prompt(taskId))}`,
    result: IngredientImageResult.shape,
    reopen: ({ taskId }) => `${claude} --resume ${taskId}`,
  });
  return IngredientImageResult.parse(found);
}
