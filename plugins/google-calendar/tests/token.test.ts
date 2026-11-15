import { expect, test } from "vite-plus/test";
import { open, seal, tokenKey } from "../token.js";

const key = Buffer.alloc(32, 7);

test("open reverses seal", () => {
  expect(open(key, seal(key, "offline-grant"))).toBe("offline-grant");
});

test("two seals of the same token differ", () => {
  expect(seal(key, "offline-grant")).not.toBe(seal(key, "offline-grant"));
});

test("a changed character opens to nothing", () => {
  const [version, iv, tag, data] = seal(key, "offline-grant").split(".");
  const changed = `${data![0] === "A" ? "B" : "A"}${data!.slice(1)}`;
  expect(open(key, [version, iv, tag, changed].join("."))).toBeUndefined();
});

test("a short key is refused", () => {
  expect(() => tokenKey({ tokenKey: Buffer.alloc(16).toString("base64") })).toThrow(
    /32 random bytes/,
  );
});
