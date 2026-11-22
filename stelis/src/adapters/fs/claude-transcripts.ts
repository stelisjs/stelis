import { access, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SessionTitles } from "../../core/sessions/services/session-launcher.js";

export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");
}

export function transcriptTitle(transcript: string): string | undefined {
  let custom: string | undefined;
  let generated: string | undefined;
  for (const line of transcript.split("\n")) {
    if (!line.includes('-title"')) {
      continue;
    }
    const entry = parsed(line);
    if (
      entry?.["type"] === "custom-title" &&
      typeof entry["customTitle"] === "string"
    ) {
      custom = entry["customTitle"].trim() || custom;
    } else if (
      entry?.["type"] === "ai-title" &&
      typeof entry["aiTitle"] === "string"
    ) {
      generated = entry["aiTitle"].trim() || generated;
    }
  }
  return custom ?? generated;
}

function parsed(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Reads session titles from the transcripts under `<configDir>/projects/<project>/<sessionId>.jsonl`. */
export class ClaudeTranscripts implements SessionTitles {
  readonly #projects: string;
  readonly #paths = new Map<string, string>();

  constructor(configDir: string = claudeConfigDir()) {
    this.#projects = join(configDir, "projects");
  }

  async title(sessionId: string): Promise<string | undefined> {
    const path = await this.#find(sessionId);
    if (path === undefined) {
      return undefined;
    }
    try {
      return transcriptTitle(await readFile(path, "utf8"));
    } catch {
      this.#paths.delete(sessionId);
      return undefined;
    }
  }

  async #find(sessionId: string): Promise<string | undefined> {
    const known = this.#paths.get(sessionId);
    if (known !== undefined) {
      return known;
    }
    const projects = await readdir(this.#projects).catch(() => []);
    const file = `${sessionId}.jsonl`;
    for (const project of projects) {
      const path = join(this.#projects, project, file);
      if (
        await access(path).then(
          () => true,
          () => false,
        )
      ) {
        this.#paths.set(sessionId, path);
        return path;
      }
    }
    return undefined;
  }
}
