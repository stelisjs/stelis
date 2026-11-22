import {
  defineBot,
  shellQuote,
  type BotConfig,
  type BotSession,
  type BotSessionContext,
} from "stelisjs";
import { z } from "zod";
import {
  DodajMaterijal,
  DodajBiljesku,
  DodajVrstuPlocice,
  SastaviPonudu,
  IzmijeniVrstuPlocice,
  DodajPlocicu,
  ReadStudio,
  PovuciVrstuPlocice,
  ZaprimiZalihu,
  PovuciPlocicu,
  IzmijeniPonudu,
  PosaljiPonudu,
  IsporuciNarudzbu,
  PosaljiUzorak,
  IzmijeniKlijenta,
  IzmijeniMaterijal,
  IzmijeniPlocicu,
  IspeciBiskvit,
  IspeciGlazuru,
  IzreziPlocice,
  OtkaziNarudzbu,
  OdobriGodisnji,
  PomakniGodisnji,
  OtkaziGodisnji,
  ZapocniGlaziranje,
  ZapocniIzradu,
} from "../commands/commands.ts";
import { ASSISTANT } from "../events/schema.ts";

export const TOOLS = [
  ReadStudio,
  IzmijeniKlijenta,
  DodajBiljesku,
  PosaljiUzorak,
  DodajVrstuPlocice,
  IzmijeniVrstuPlocice,
  PovuciVrstuPlocice,
  DodajPlocicu,
  IzmijeniPlocicu,
  PovuciPlocicu,
  DodajMaterijal,
  IzmijeniMaterijal,
  ZaprimiZalihu,
  SastaviPonudu,
  IzmijeniPonudu,
  PosaljiPonudu,
  ZapocniIzradu,
  IzreziPlocice,
  OtkaziNarudzbu,
  IspeciBiskvit,
  ZapocniGlaziranje,
  IspeciGlazuru,
  IsporuciNarudzbu,
  OdobriGodisnji,
  PomakniGodisnji,
  OtkaziGodisnji,
];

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
  ...TOOLS.map((tool) => tool.name),
  "stelis_say",
  "stelis_chat_history",
].map((name) => `mcp__stelis__${name}`);

function messages(session: BotSessionContext) {
  const pending = session.getPendingMessages();
  const recent = session.getMessages({ withinMs: 10 * 60_000 });
  return {
    earlier: recent.slice(0, recent.length - pending.length),
    messages: pending.map((message) => message.content),
  };
}

type State = ReturnType<typeof messages>;

function messageBlocks({ earlier, messages }: State) {
  const conversation = earlier
    .map(({ from, content }) => `${from}: ${content}`)
    .join("\n\n");
  return [
    ...(earlier.length === 0
      ? []
      : [`## Earlier in this chat, for context\n\n${conversation}`]),
    ...messages.map((text) => `## Message from the owner\n\n${text}`),
  ];
}

const instructions = [
  "You keep the records of a tile workshop's studio for its owner: the tile catalogue, clay and glaze stock, clients and their notes, samples, enquiries, quotes, orders and the production line. The owner asks in chat for changes they would otherwise make by hand in the studio, or asks about the records.",
  "For each message:",
  "1. Call `ReadStudio` for the current records and find what the message is about. The owner names things by name, email or description; the tools take the ids `ReadStudio` returns.",
  "2. Make the change with the tool for it. The update tools take only the fields to change. Ask with `stelis_say` before changing anything when more than one record fits, when the message leaves a value open, or before retiring a tile, cancelling an order or cancelling godišnji.",
  "3. A tool that comes back rejected or failed says why. Tell the owner the reason instead of working around it.",
  "4. Answer with `stelis_say` in a sentence or two: what you changed, with the old and new values, or the answer to the question.",
  "The owners run the workshop in Croatian. Write every reply in Croatian, whatever language the message is in.",
  "Every tile in the catalogue is made from a tile type (`vrstaId`): the unglazed shape with its dimensions and drying time. A shape run (`ZapocniIzradu`) is pressed, cut (`IzreziPlocice`) and bisque-fired (`IspeciBiskvit`); its good pieces go on the bisque shelf of that tile type. A glaze run (`ZapocniGlaziranje`) takes bisque off the shelf for one order and is fired again (`IspeciGlazuru`); an order ships once enough of its pieces have come out of the glaze firing. `OtkaziNarudzbu` cancels an order that has not shipped: its unfired runs stop and the clay and glaze reserved for them are freed. Clay is reserved for a shape run and glaze for a glaze run, by each material's `poKomadu` rate for the tile type. `ZaprimiZalihu` records a delivery; what is on hand and in use follows from deliveries, reservations and firings. A tile's `cijene` lists euro prices per square metre by the number of colours in the combination, lowest first; an enquiry is priced at the highest tier at or under the colours the client chose. Clients choose colours by code from the chart (001 to 028); a tile's `boja` is only the hex of its showcase photo.",
  "Godišnji is an employee's leave, from `od` to `do` inclusive. `OdobriGodisnji` records a new span, `PomakniGodisnji` moves an existing one to new dates, and `OtkaziGodisnji` removes it. A span may not end before it starts or overlap that person's other godišnji; when a new span overlaps one, offer to move that one instead. A date without a year is in the current year, even when it has passed.",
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

export const assistant = defineBot<State, typeof settings>({
  id: ASSISTANT,
  name: "Assistant",
  configurable: settings,
  state: messages,
  newSessionPrompt: (state) =>
    [instructions, ...messageBlocks(state)].join("\n\n"),
  newSession: (session, _state, config) => claude(session, config),
  reopenTerminal: (session, _state, { model }) =>
    `claude --model ${model} --resume ${session.thread?.resume ?? session.runId}`,
  mcpTools: TOOLS,
});
