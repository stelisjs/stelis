import { PluginNotConfigured, projection, type HandlerContext } from "stelisjs";
import { SettingsChanged } from "./events.js";

export interface GoogleCalendarOptions {
  clientId?: string;
  clientSecret?: string;
}

export interface OAuthClient {
  client_id: string;
  client_secret: string;
}

type Settings = { clientId: string; clientSecret: string } | undefined;

const savedSettings = projection([SettingsChanged], {
  initial: (): Settings => undefined,
  reduce: (settings, event) => (SettingsChanged.is(event) ? event.payload : settings),
});

export async function oauthClient(
  options: GoogleCalendarOptions,
  getState: HandlerContext["getState"],
): Promise<OAuthClient | undefined> {
  const saved = await getState(savedSettings);
  const id = saved?.clientId ?? options.clientId ?? process.env.GOOGLE_CLIENT_ID;
  const secret = saved?.clientSecret ?? options.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET;
  return id && secret ? { client_id: id, client_secret: secret } : undefined;
}

export async function requireOAuthClient(
  options: GoogleCalendarOptions,
  getState: HandlerContext["getState"],
): Promise<OAuthClient> {
  const client = await oauthClient(options, getState);
  if (!client) {
    throw new PluginNotConfigured(
      "Set the OAuth client in Settings > Plugins > google-calendar or set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET before connecting a Google calendar.",
    );
  }
  return client;
}
