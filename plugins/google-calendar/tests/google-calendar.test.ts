import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { appended, dispatch, expectRejected, setupApp } from "stelisjs/testing";
import {
  Connect,
  createGoogleCalendarPlugin,
  Disconnect,
  ReadConsentUrl,
  ReadEvents,
} from "../config.js";
import { local } from "stelisjs";

const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const EVENTS =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const PAGE = "http://localhost:1237/";
const NOVEMBER = { from: "2026-11-01", to: "2026-12-01" };

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const pages = [
  {
    summary: "ana@example.com",
    items: [
      {
        id: "supplier",
        summary: "Supplier meeting",
        start: { dateTime: "2026-11-02T09:00:00+01:00" },
        end: { dateTime: "2026-11-02T10:00:00+01:00" },
        htmlLink: "https://calendar.google.com/event?eid=supplier",
      },
    ],
    nextPageToken: "second",
  },
  {
    summary: "ana@example.com",
    items: [
      {
        id: "fair",
        start: { date: "2026-11-14" },
        end: { date: "2026-11-16" },
      },
    ],
  },
];

let google: ReturnType<typeof vi.fn<typeof fetch>>;

const urlOf = (input: Parameters<typeof fetch>[0]) =>
  new URL(input instanceof Request ? input.url : input);
const calls = (url: string) =>
  google.mock.calls.filter(([input]) => urlOf(input).href.startsWith(url));
const form = (call: Parameters<typeof fetch>) =>
  Object.fromEntries(call[1]?.body as URLSearchParams);

setupApp(
  {
    api: local({ db: "postgres://localhost/test" }),
    plugins: [createGoogleCalendarPlugin()],
    events: {},
  },
  { beforeEach, afterEach },
);

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "env.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "env-secret");
  vi.stubEnv("GOOGLE_TOKEN_KEY", Buffer.alloc(32, 7).toString("base64"));
  google = vi.fn<typeof fetch>(async (input, init) => {
    const url = urlOf(input);
    if (url.href === REVOKE) {
      return reply({});
    }
    if (url.href === TOKEN) {
      const grant = new URLSearchParams(init?.body as URLSearchParams).get(
        "grant_type",
      );
      return reply(
        grant === "authorization_code"
          ? { access_token: "first", refresh_token: "offline-grant" }
          : { access_token: "fresh" },
      );
    }
    return reply(pages[url.searchParams.get("pageToken") === "second" ? 1 : 0]);
  });
  vi.stubGlobal("fetch", google);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("connecting a Google calendar", () => {
  test("sends the user to Google's consent page for an offline, read-only grant", async () => {
    const { url } = await dispatch(ReadConsentUrl, {
      redirectUri: PAGE,
      state: "s",
    });

    const consent = new URL(url);
    expect(consent.origin + consent.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(Object.fromEntries(consent.searchParams)).toEqual({
      client_id: "env.apps.googleusercontent.com",
      redirect_uri: PAGE,
      response_type: "code",
      scope: "https://www.googleapis.com/auth/calendar.readonly",
      access_type: "offline",
      prompt: "consent",
      state: "s",
    });
  });

  test("refuses the consent page without an OAuth client", async () => {
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");

    await expectRejected(
      ReadConsentUrl,
      { redirectUri: PAGE, state: "s" },
      /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/,
    );
  });

  test("refuses the consent page without a key for the refresh token", async () => {
    vi.stubEnv("GOOGLE_TOKEN_KEY", "");

    await expectRejected(
      ReadConsentUrl,
      { redirectUri: PAGE, state: "s" },
      /GOOGLE_TOKEN_KEY/,
    );
  });

  test("trades the code for a refresh token that the log holds only encrypted", async () => {
    await dispatch(Connect, { code: "code", redirectUri: PAGE });

    expect(form(calls(TOKEN)[0]!)).toEqual({
      client_id: "env.apps.googleusercontent.com",
      client_secret: "env-secret",
      grant_type: "authorization_code",
      code: "code",
      redirect_uri: PAGE,
    });
    const [connected] = appended().filter(
      ({ type }) => type === "google-calendar.Connected",
    );
    expect(connected?.payload).toEqual({
      refreshToken: expect.stringMatching(/^v1\./),
    });
    expect(JSON.stringify(appended())).not.toContain("offline-grant");
  });

  test("passes on Google's refusal of the code", async () => {
    google.mockResolvedValueOnce(reply({ error: "invalid_grant" }, 400));

    await expectRejected(
      Connect,
      { code: "code", redirectUri: PAGE },
      /HTTP 400 to the token request/,
    );
  });

  test("revokes the token on disconnecting and reads no calendar after", async () => {
    await dispatch(Connect, { code: "code", redirectUri: PAGE });
    await dispatch(Disconnect, {});

    expect(form(calls(REVOKE)[0]!)).toEqual({ token: "offline-grant" });
    expect(await dispatch(ReadEvents, NOVEMBER)).toEqual({ calendar: null });
  });
});

describe("the connected calendar", () => {
  test("is not read before a user connects one", async () => {
    expect(await dispatch(ReadEvents, NOVEMBER)).toEqual({ calendar: null });
    expect(google).not.toHaveBeenCalled();
  });

  test("reads every page of the primary calendar with a refreshed access token", async () => {
    await dispatch(Connect, { code: "code", redirectUri: PAGE });
    google.mockClear();

    const { calendar } = await dispatch(ReadEvents, NOVEMBER);

    expect(calendar).toEqual({
      name: "ana@example.com",
      events: [
        {
          id: "supplier",
          title: "Supplier meeting",
          start: "2026-11-02T09:00:00+01:00",
          end: "2026-11-02T10:00:00+01:00",
          allDay: false,
          url: "https://calendar.google.com/event?eid=supplier",
        },
        {
          id: "fair",
          title: "",
          start: "2026-11-14",
          end: "2026-11-16",
          allDay: true,
        },
      ],
    });
    expect(form(calls(TOKEN)[0]!)).toMatchObject({
      grant_type: "refresh_token",
      refresh_token: "offline-grant",
    });
    const [list] = calls(EVENTS);
    expect(Object.fromEntries(urlOf(list![0]).searchParams)).toMatchObject({
      singleEvents: "true",
      timeMin: "2026-11-01T00:00:00Z",
      timeMax: "2026-12-01T00:00:00Z",
    });
    expect(new Headers(list![1]?.headers).get("authorization")).toBe(
      "Bearer fresh",
    );
  });

  test("reads no calendar once the token key changes", async () => {
    await dispatch(Connect, { code: "code", redirectUri: PAGE });
    vi.stubEnv("GOOGLE_TOKEN_KEY", Buffer.alloc(32, 8).toString("base64"));
    google.mockClear();

    expect(await dispatch(ReadEvents, NOVEMBER)).toEqual({ calendar: null });
    expect(calls(TOKEN)).toEqual([]);
  });
});
