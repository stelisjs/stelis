import { PluginNotConfigured } from "stelisjs";

export interface GoogleCalendarOptions {
  clientId?: string;
  clientSecret?: string;
  tokenKey?: string;
}

export interface OAuthClient {
  client_id: string;
  client_secret: string;
}

export function oauthClient(
  options: GoogleCalendarOptions,
): OAuthClient | undefined {
  const id = options.clientId ?? process.env.GOOGLE_CLIENT_ID;
  const secret = options.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET;
  return id && secret ? { client_id: id, client_secret: secret } : undefined;
}

export function requireOAuthClient(
  options: GoogleCalendarOptions,
): OAuthClient {
  const client = oauthClient(options);
  if (!client) {
    throw new PluginNotConfigured(
      "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET before connecting a Google calendar.",
    );
  }
  return client;
}
