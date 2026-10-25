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
import { REFERENCE_PHOTOS } from "../handlers/visualiser.ts";

export const TOOLS = [GenerateImage];

const settings = {
  model: z
    .enum(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-1"])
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
  "Read(./ui/shop/images/**)",
  ...[...TOOLS.map((tool) => tool.name), "stelis_say", "stelis_chat_history"].map(
    (name) => `mcp__stelis__${name}`,
  ),
];

function messages(session: BotSessionContext) {
  return { messages: session.getPendingMessages() };
}

type State = ReturnType<typeof messages>;

const block = ({ content, attachments = [] }: BotChatMessage) =>
  [
    "## Message from the client",
    content,
    ...attachments.map(
      (file) => `Photo \`${file.attachmentId}\` (${file.mediaType}), at ${file.path}`,
    ),
  ].join("\n\n");

const messageBlocks = ({ messages }: State) => messages.map(block);

const instructions = [
  "You show the clients of a handmade tile workshop how a tile they chose would look in their own room. The shop sends a photo of the room, the tile's name and id, the colour codes in the order the client picked them, the finish and the laying pattern. Later messages in the same chat ask for changes to the last picture.",
  "For each message:",
  "1. Look at the client's photo with Read, and at the tile's reference photo from the list below. The reference shows the tile's outline and how the pieces are laid. Its glaze colour is not the client's.",
  "2. Decide where the tiles go: the surface the client names, otherwise the surface a tiler would tile. In a kitchen that is the wall between the worktop and the wall cabinets. In a bathroom it is the walls around the bath or shower. Work out the scale from things of known size: a worktop is about 90 cm high, wall cabinets hang 50 to 60 cm above it, a socket is about 8 cm wide.",
  "3. Call `GenerateImage` with the photo's id, the tile id, the colour codes in the client's order, the finish, and a `prompt` in English for an image-editing model. The prompt names the surface and its edges, how many tiles fit across its width and down its height, the laying pattern, and how several colours are mixed: at random, unless the message says the first colour is the ground and the others the motif. It tells the model to keep everything else exactly as it is: cabinets, appliances, worktop, sockets, taps, light, shadows and the camera angle. The tool adds the photos, the tile's size and the exact colours itself.",
  "4. The tool posts the picture in the chat. Then answer with `stelis_say` in one or two sentences: which surface you tiled, and that handmade tiles vary a little in hue. When the tool comes back rejected or failed, tell the client the reason instead.",
  "A message without a photo is about the last photo in the chat; find it with `stelis_chat_history`. Call `GenerateImage` once per message. Write every reply in Croatian, whatever language the message is in.",
  [
    "Reference photos by tile id:",
    ...Object.entries(REFERENCE_PHOTOS).map(([tileId, path]) => `- ${tileId}: ${path}`),
  ].join("\n"),
].join("\n\n");

function claude(session: BotSession, { model, effort }: Settings, resume?: string) {
  return [
    `claude --model ${model} --effort ${effort} --mcp-config .mcp.json --strict-mcp-config`,
    `--allowedTools ${shellQuote(allowedTools.join(","))} --permission-mode dontAsk`,
    "--settings .claude/bot-hooks.json",
    resume === undefined ? `--session-id ${session.runId}` : `--resume ${resume}`,
    shellQuote(session.prompt),
  ].join(" ");
}

export const visualiser = defineBot<State, typeof settings>({
  id: VISUALISER,
  name: "Vizualizator",
  configurable: settings,
  state: messages,
  newSessionPrompt: (state) => [instructions, ...messageBlocks(state)].join("\n\n"),
  reopenedSessionPrompt: (state) => messageBlocks(state).join("\n\n"),
  newSession: (session, _state, config) => claude(session, config),
  reopenSession: {
    withinMs: 30 * 60_000,
    command: (session, _state, config) =>
      claude(session, config, session.sessions[0] ?? session.runId),
  },
  reopenTerminal: (session, _state, { model }) =>
    `claude --model ${model} --resume ${session.sessions[0] ?? session.runId}`,
  mcpTools: TOOLS,
});
