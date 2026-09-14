import { defineBot, shellQuote, type BotSession } from "stelisjs";
import { readCookbook, scanRecipe, updatePantry } from "../workflows/tools.ts";
import { addRecipe, editRecipe } from "../workflows/recipes.ts";
import { pictureIngredients } from "../workflows/ingredients.ts";
import { workflowStatus } from "../workflows/status.ts";
import { languageInstructions, readLanguage } from "../prompts/language.ts";
import { botConfig } from "./config.ts";
import { botWorkflowInstructions } from "../prompts/workflow.ts";

// Interactive, so the dashboard terminal takes keystrokes; the Stop hook in
// `.claude/bot-hooks.json` ends the session when a turn is over.
const claude = 'claude --model sonnet --mcp-config .mcp.json --strict-mcp-config --allowedTools "mcp__stelis" --permission-mode dontAsk --settings .claude/bot-hooks.json';
async function sessionPrompt(session: BotSession, instructions?: string): Promise<string> {
  const languagePrompt = instructions ?? languageInstructions(await readLanguage(session.stelisUrl));
  const history = await session.history();
  const current = history.findIndex(message => message.messageId === session.message.messageId);
  // Later messages may already be queued for another turn. Do not act on them here.
  const previous = (current < 0 ? history : history.slice(0, current))
    .map(({ from, content }) => ({ from, content }));
  return `${session.prompt}\n\n${languagePrompt}

${botWorkflowInstructions}

Earlier chat messages:
${JSON.stringify(previous)}

Current user message:
${session.message.content}`;
}
// A new Claude session per turn recovers from missing local session files using the Stelis log.
export const botCommand = async (session: BotSession, instructions?: string) =>
  `${claude} --session-id ${session.taskId} ${shellQuote(await sessionPrompt(session, instructions))}`;

export const cookbookBot = defineBot({
  name: botConfig.name, command: botCommand,
  tools: [workflowStatus, readCookbook, addRecipe, editRecipe, updatePantry, scanRecipe, pictureIngredients],
  persona: `Manage recipes and pantry stock through the cookbook workflows.
Pass the human's full recipe request, including URLs and clarifications, as request to
addRecipe or editRecipe. These workers handle research, translation and recipe data.
Resolve editRecipe's recipeId from workflowStatus; ask if the title is ambiguous.
Tell the human what work you are starting. On success summarize the result and cite its sources.

For pantry requests, readCookbook, then updatePantry with only the requested changes.
Reuse ingredient IDs and preserve quantities and locations unless changed by the human.
Set stock to out when used up, low when running low, and plenty when on hand.
Adding a recipe does not change pantry stock. The ingredient index updates automatically.
Use scanRecipe to compare a recipe with pantry stock. Its available flag means present,
not necessarily enough; compare compatible quantities and explain any uncertainty.

When asked to find or fill in ingredient pictures, start pictureIngredients. It searches
the web for a stock photo for each ingredient in the index that has none, and saves what
it finds; it may picture none if nothing suitable turns up. Report which ingredients were
pictured and cite their sources.`,
});
