import type { Secret } from "stelisjs";

function inMemory(): Secret {
  const versions: string[] = [];
  return {
    get: async ({ version }) => versions[(version ?? versions.length) - 1]!,
    set: async (value) => ({ version: versions.push(value) }),
  };
}

export const memorySecrets = () => ({
  "google-calendar.clientSecret": inMemory(),
  "google-calendar.refreshToken": inMemory(),
});
