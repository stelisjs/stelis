import {
  local,
  chatHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import googleCalendar from "stelisjs/plugins/google-calendar";
import openRouter from "stelisjs/plugins/openrouter";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  addMaterial,
  dodajVrstuPlocice,
  izmijeniVrstuPlocice,
  listTile,
  povuciVrstuPlocice,
  receiveStock,
  retireTile,
  updateMaterial,
  updateTile,
} from "./handlers/catalogue.ts";
import {
  addNote,
  requestSample,
  saveEnquiry,
  shipSample,
  submitEnquiry,
  updateCustomer,
} from "./handlers/customers.ts";
import {
  acceptQuote,
  declineQuote,
  draftQuote,
  reviseQuote,
  sendQuote,
} from "./handlers/quotes.ts";
import {
  shipOrder,
  ispeciBiskvit,
  ispeciGlazuru,
  izreziPlocice,
  otkaziNarudzbu,
  zapocniGlaziranje,
  zapocniIzradu,
} from "./handlers/production.ts";
import {
  dodijeliVjestinu,
  odobriGodisnji,
  oduzmiVjestinu,
  otkaziGodisnji,
  pomakniGodisnji,
} from "./handlers/employees.ts";
import { readStudio } from "./handlers/studio.ts";
import {
  endVisualiserSession,
  generateImage,
  requestVisualisation,
} from "./handlers/visualiser.ts";
import { visualiserSessionEnded } from "./process-managers/visualiser.ts";
import { seedData } from "./seedData.ts";
import { demoData } from "./demoData.ts";
import { assistant, TOOLS } from "./bots/assistant.ts";
import { visualiser, TOOLS as VISUALISER_TOOLS } from "./bots/visualiser.ts";

export default {
  plugins: [googleCalendar, openRouter],
  api: local({
    db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
    port: 2220,
  }),
  events,
  commands,
  seedData: [...seedData, ...demoData],
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
    readStudio,
    dodajVrstuPlocice,
    izmijeniVrstuPlocice,
    povuciVrstuPlocice,
    listTile,
    updateTile,
    retireTile,
    addMaterial,
    updateMaterial,
    receiveStock,
    requestSample,
    shipSample,
    saveEnquiry,
    submitEnquiry,
    updateCustomer,
    addNote,
    dodijeliVjestinu,
    oduzmiVjestinu,
    odobriGodisnji,
    pomakniGodisnji,
    otkaziGodisnji,
    draftQuote,
    reviseQuote,
    sendQuote,
    acceptQuote,
    declineQuote,
    zapocniIzradu,
    izreziPlocice,
    ispeciBiskvit,
    zapocniGlaziranje,
    ispeciGlazuru,
    otkaziNarudzbu,
    shipOrder,
    requestVisualisation,
    generateImage,
    endVisualiserSession,
  ],
  processManagers: { visualiserSessionEnded },
  bots: [assistant, visualiser],
  mcp: { tools: [...TOOLS, ...VISUALISER_TOOLS] },
  ui: [
    { port: 2221, entrypoint: "./ui/studio" },
    { port: 2222, entrypoint: "./ui/showroom" },
  ],
} satisfies StelisConfig;
