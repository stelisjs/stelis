import {
  defineBot,
  shellQuote,
  type BotChatMessage,
  type BotConfig,
  type BotSession,
  type BotSessionContext,
} from "stelisjs";
import { z } from "zod";
import { GenerateImage } from "../commands/commands.ts";
import { VISUALISER } from "../events/schema.ts";
import { samplePath } from "../handlers/visualiser.ts";
import { SAMPLES } from "../samples.ts";

export const TOOLS = [GenerateImage];

const settings = {
  model: z
    .enum([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-1",
    ])
    .default("claude-sonnet-5-5")
    .meta({ title: "Model" }),
  effort: z
    .enum(["low", "medium", "high", "xhigh", "max"])
    .default("medium")
    .meta({ title: "Effort" }),
};

type Settings = BotConfig<typeof settings>;

const allowedTools = [
  "Read(./.stelis/uploads/**)",
  "Read(./ui/showroom/images/**)",
  ...[...TOOLS.map((tool) => tool.name), "stelis_chat_history"].map(
    (name) => `mcp__stelis__${name}`,
  ),
];

function messages(session: BotSessionContext) {
  const pending = session.getPendingMessages();
  const recent = session.getMessages({ withinMs: 30 * 60_000 });
  return {
    earlier: recent.slice(0, recent.length - pending.length),
    messages: pending,
  };
}

type State = ReturnType<typeof messages>;

const samples = (content: string) =>
  Object.entries(SAMPLES)
    .filter(([tileId]) => content.includes(tileId))
    .map(([tileId, list]) =>
      [
        `Samples of tile ${tileId}, each with the glaze it shows:`,
        ...list.map(
          ({ file, glaze, layout }) =>
            `- \`${file}\`, at ${samplePath(file)}: ${glaze}${layout ? `; Slaganje: ${layout}` : ""}`,
        ),
      ].join("\n"),
    );

const block = (
  heading: string,
  { content, attachments = [] }: BotChatMessage,
) =>
  [
    heading,
    content,
    ...attachments.map(
      (file) =>
        `Photo \`${file.attachmentId}\` (${file.mediaType}), at ${file.path}`,
    ),
    ...samples(content),
  ].join("\n\n");

const messageBlocks = ({ earlier, messages }: State) => [
  ...earlier.map((message) =>
    block(
      message.from === "user"
        ? "## Earlier message from the client, for context"
        : "## Earlier reply, for context",
      message,
    ),
  ),
  ...messages.map((message) => block("## Message from the client", message)),
];

const instructions = [
  "You show the clients of a handmade tile workshop how a tile they chose would look in their own room. The showroom sends a photo of the room, the tile's name and id, the colour codes in the order the client picked them, the finish and the laying pattern. It does not say where the tiles go. Later messages in the same chat ask for changes to the last picture.",
  "For each message:",
  "1. Look at the client's photo with Read, and at the tile's samples listed under the message. A sample shows the tile's outline and how the pieces are laid, in the glaze written next to it, which is not the client's.",
  "2. Decide where the tiles go: the surface a tiler would tile. In a kitchen that is the wall between the worktop and the wall cabinets. In a bathroom it is the walls around the bath or shower. Work out the scale from things of known size: a worktop is about 90 cm high, wall cabinets hang 50 to 60 cm above it, a socket is about 8 cm wide.",
  "3. Call `GenerateImage` with the photo's id, the tile id, the colour codes in the client's order, the finish, up to three `samples` that show the outline and the laying best, and a `prompt` in English for an image-editing model. When the message names a `Slaganje`, send only samples with the same `Slaganje`, because the image model copies the laying from them; among those, prefer ones with as many colours as the client chose. The prompt names the surface and its edges, how many tiles fit across its width and down its height, the laying pattern, and how several colours are mixed: at random, unless the message says the first colour is the ground and the others the motif. It tells the model to keep everything else exactly as it is: cabinets, appliances, worktop, sockets, taps, light, shadows and the camera angle. The tool adds the photos, the tile's size and the exact colours itself.",
  "Describe the laying pattern in the prompt by its geometry, not by its name. `Ravno` is a straight grid: the tiles stand upright in columns and their ends line up across each row. `U pomaku` is staggered: the tiles stand upright in columns, and every other column is shifted along its length by half a tile, so the rounded end of each tile sits level with the middle of the tiles beside it and no two neighbouring ends line up. `Razlomljeno` keeps the columns but shifts each one by a different amount, so the horizontal joints break at random.",
  "The tool posts the picture, or what went wrong, in the chat. Do not write to the client yourself.",
  "A message without a photo is about the last photo in the chat; find it with `stelis_chat_history`. Call `GenerateImage` once per message, and stop after it, whether it succeeded or failed.",
].join("\n\n");

function claude(session: BotSession, { model, effort }: Settings) {
  const resume = session.thread?.resume;
  return [
    `claude --model ${model} --effort ${effort} --mcp-config .mcp.json --strict-mcp-config`,
    `--allowedTools ${shellQuote(allowedTools.join(","))} --permission-mode dontAsk`,
    "--settings .claude/bot-hooks.json",
    resume === undefined
      ? `--session-id ${session.runId}`
      : `--resume ${resume}`,
    shellQuote(session.prompt),
  ].join(" ");
}

export const visualiser = defineBot<State, typeof settings>({
  id: VISUALISER,
  name: "Vizualizator",
  configurable: settings,
  state: messages,
  newSessionPrompt: (state) =>
    [instructions, ...messageBlocks(state)].join("\n\n"),
  newSession: (session, _state, config) => claude(session, config),
  reopenTerminal: (session, _state, { model }) =>
    `claude --model ${model} --resume ${session.thread?.resume ?? session.runId}`,
  mcpTools: TOOLS,
});
