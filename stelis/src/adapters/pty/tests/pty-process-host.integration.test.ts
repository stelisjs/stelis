import { expect, test } from "vite-plus/test";
import { PtyProcessHost } from "../pty-process-host.js";

test("the scrollback starts with the modes its trimmed output switched", async () => {
  const host = new PtyProcessHost({
    projectRoot: process.cwd(),
    configKey: "workflows",
    maxScrollbackBytes: 64,
  });
  const handle = host.spawn({
    label: "modes",
    vars: {},
    command: String.raw`printf '\033[?1049h\033[?1004;2004h'; sleep 0.1; printf '\033[?2004l'; sleep 0.1; head -c 400 /dev/zero | tr '\0' x`,
  });
  await handle.exited;

  expect(handle.scrollback()[0]).toBe("\x1b[?1049h\x1b[?1004h\x1b[?2004l");
});
