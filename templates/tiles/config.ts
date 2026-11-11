import type { StelisConfig } from "stelisjs";
import googleCalendar from "stelisjs/plugins/google-calendar";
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
} from "./handlers/employees.ts";
import { readStudio } from "./handlers/studio.ts";
import {
  endVisualiserSession,
  generateImage,
  requestVisualisation,
} from "./handlers/visualiser.ts";
import { visualiserSessionEnded } from "./process-managers/visualiser.ts";
import { fileSecret } from "./secrets.ts";
import { seedData } from "./seedData.ts";
import { demoData } from "./demoData.ts";
import { assistant, TOOLS } from "./bots/assistant.ts";
import { visualiser, TOOLS as VISUALISER_TOOLS } from "./bots/visualiser.ts";

export default {
  plugins: [googleCalendar],
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  commands,
  seedData: [...seedData, ...demoData],
  secretManager: {
    "google-calendar.clientSecret": fileSecret("google-calendar.clientSecret"),
    "google-calendar.refreshToken": fileSecret("google-calendar.refreshToken"),
  },
  handlers: [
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
    { port: 1237, entrypoint: "./ui/studio" },
    { port: 1238, entrypoint: "./ui/showroom" },
  ],
} satisfies StelisConfig;
