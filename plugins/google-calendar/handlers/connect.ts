import { defineHandler } from "stelisjs";
import { Connect, Disconnect, ReadConsentUrl } from "../commands.js";
import { Connected, Disconnected } from "../events.js";
import { CONSENT, refreshToken, REVOKE, SCOPE, token } from "../google.js";
import { requireOAuthClient, type GoogleCalendarOptions } from "../options.js";
import { open, requireTokenKey, seal, tokenKey } from "../token.js";

export function createReadConsentUrlHandler(options: GoogleCalendarOptions) {
  return defineHandler({
    trigger: ReadConsentUrl,
    async handler({ payload }) {
      const client = requireOAuthClient(options);
      requireTokenKey(options);
      const query = new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: payload.redirectUri,
        response_type: "code",
        scope: SCOPE,
        access_type: "offline",
        prompt: "consent",
        state: payload.state,
      });
      return { url: `${CONSENT}?${query.toString()}` };
    },
  });
}

export function createConnectHandler(options: GoogleCalendarOptions) {
  return defineHandler({
    trigger: Connect,
    async handler({ payload }, { emit, signal }) {
      const client = requireOAuthClient(options);
      const key = requireTokenKey(options);
      const { refresh_token } = await token<{ refresh_token: string }>(
        {
          ...client,
          grant_type: "authorization_code",
          code: payload.code,
          redirect_uri: payload.redirectUri,
        },
        signal,
      );
      await emit(Connected.create({ refreshToken: seal(key, refresh_token) }));
    },
  });
}

export function createDisconnectHandler(options: GoogleCalendarOptions) {
  return defineHandler({
    trigger: Disconnect,
    async handler(_command, { emit, getState, signal }) {
      const refresh = open(tokenKey(options), await getState(refreshToken));
      if (refresh) {
        await fetch(REVOKE, {
          method: "POST",
          signal,
          body: new URLSearchParams({ token: refresh }),
        });
      }
      await emit(Disconnected.create({}));
    },
  });
}
