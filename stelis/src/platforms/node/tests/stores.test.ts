import { expect, test } from "vite-plus/test";
import { local } from "../../../core/config/definitions/api.js";
import { logLocation } from "../stores.js";

const api = (db?: string) => ({
  ...local(db === undefined ? {} : { db }),
  port: 0,
});

test("without db the log is .stelis/log.db in the project", () => {
  expect(logLocation(api(), "/work/app")).toEqual({
    kind: "sqlite",
    file: "/work/app/.stelis/log.db",
    shown: ".stelis/log.db",
  });
});

test("a db that is not a Postgres URL is a file path relative to the project", () => {
  expect(logLocation(api("./data/log.db"), "/work/app")).toEqual({
    kind: "sqlite",
    file: "/work/app/data/log.db",
    shown: "data/log.db",
  });
  expect(logLocation(api("/var/stelis/log.db"), "/work/app")).toMatchObject({
    file: "/var/stelis/log.db",
    shown: "/var/stelis/log.db",
  });
});

test("a postgres:// or postgresql:// db keeps the log in Postgres", () => {
  for (const url of [
    "postgres://localhost/tiles",
    "postgresql://localhost/tiles",
  ]) {
    expect(logLocation(api(url), "/work/app")).toEqual({
      kind: "postgres",
      url,
    });
  }
});
