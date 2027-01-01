import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { claudeCommand } from "stelisjs";
import { dockerSandbox } from "stelisjs/bots/claude/sandbox";

const SHIPPED = resolve("stelis/dist/bots/claude/sandbox");
const SCRIPTS = join(import.meta.dirname, "..", "sandbox");

let state: string;
let sbx: string;

const sandboxOf = (command: string) => command.split(" ").at(-2)!;

const calls = () =>
  existsSync(join(state, "calls"))
    ? readFileSync(join(state, "calls"), "utf8").trim().split("\n")
    : [];

beforeEach(() => {
  state = realpathSync(mkdtempSync(join(tmpdir(), "stelis-sbx-")));
  sbx = join(state, "sbx");
  writeFileSync(
    sbx,
    `#!/bin/sh
state=${state}
printf '%s\\n' "$*" | head -1 >> "$state/calls"
case "$1" in
  ls)
    cat "$state/sandboxes" 2>/dev/null
    ;;
  create)
    while [ "$1" != "--name" ]; do shift; done
    echo "$2" >> "$state/sandboxes"
    ;;
  exec)
    case "$*" in
      *" -it "*)
        trap 'exit 143' TERM HUP
        echo started > "$state/session"
        while :; do sleep 0.1; done
        ;;
    esac
    ;;
esac
exit 0
`,
  );
  chmodSync(sbx, 0o755);
});

test("a folder's sandbox is made when its first session starts, with the folder, the app's folder to read and the network", async () => {
  const team = join(state, "The Team");
  const claude = dockerSandbox({ folder: team, name: "builder", sbx });
  const name = sandboxOf(claudeCommand(claude, join(team, "bots")));

  await Promise.all([
    claude.prepare!({ cwd: join(team, "bots") }),
    claude.prepare!({ cwd: team }),
  ]);
  await claude.prepare!({ cwd: team });

  expect(name).toMatch(/^builder-the-team-[0-9a-f]{8}$/);
  expect(claude.host).toBe("host.docker.internal");
  expect(calls()).toEqual([
    "ls --quiet",
    `create --no-progress --name ${name} claude ${team} ${process.cwd()}:ro`,
    `policy allow network --sandbox ${name} **`,
    `exec --user root ${name} sh ${SHIPPED}/prepare.sh ${resolve("node_modules/.bin/stelis")} 24`,
  ]);
});

test("a sandbox that holds the app's folder gets no second folder, and a sandbox that is there is not made again", async () => {
  const claude = dockerSandbox({ sbx });
  const name = sandboxOf(claudeCommand(claude, undefined));
  writeFileSync(join(state, "sandboxes"), `${name}\n`);

  await claude.prepare!({});

  expect(calls()).toEqual([
    "ls --quiet",
    `exec --user root ${name} sh ${SHIPPED}/prepare.sh ${resolve("node_modules/.bin/stelis")} 24`,
  ]);

  writeFileSync(join(state, "sandboxes"), "");
  await dockerSandbox({ sbx }).prepare!({ cwd: resolve("bots") });

  expect(calls()).toContain(
    `create --no-progress --name ${name} claude ${process.cwd()}`,
  );
});

test("a sandbox holds more folders, each to read or to write, and other folders are another sandbox", async () => {
  const work = join(state, "work");
  const paper = join(state, "paper");
  const only = dockerSandbox({ folder: work, sbx });
  const read = dockerSandbox({
    folder: work,
    folders: [{ path: paper, readOnly: true }],
    sbx,
  });
  const write = dockerSandbox({
    folder: work,
    folders: [{ path: paper }],
    sbx,
  });
  const names = [only, read, write].map((claude) =>
    sandboxOf(claudeCommand(claude, work)),
  );

  await read.prepare!({ cwd: work });
  await write.prepare!({ cwd: paper });

  expect(new Set(names).size).toBe(3);
  expect(calls().filter((call) => call.startsWith("create"))).toEqual([
    `create --no-progress --name ${names[1]} claude ${work} ${paper}:ro ${process.cwd()}:ro`,
    `create --no-progress --name ${names[2]} claude ${work} ${paper} ${process.cwd()}:ro`,
  ]);
});

test("a session outside the folder its sandbox holds does not start", async () => {
  const claude = dockerSandbox({ folder: "/team", sbx });

  await expect(claude.prepare!({ cwd: "/elsewhere" })).rejects.toThrow(
    'A session works in "/elsewhere", which is outside "/team", the folder its sandbox holds.',
  );
  expect(calls()).toEqual([]);
});

test("a session on a computer without sbx does not start, and says what to install", async () => {
  const claude = dockerSandbox({ sbx: join(state, "missing") });

  await expect(claude.prepare!({})).rejects.toThrow(
    "this computer has no `sbx`",
  );
});

test("a variable that is not a name is refused", () => {
  expect(() => dockerSandbox({ env: ["A B"] })).toThrow(
    '"A B" in env is not the name of a variable.',
  );
});

test("Claude Code runs in the sandbox in the session's folder with the variables a session reaches stelis by, and stopping the session stops it there", async () => {
  const claude = dockerSandbox({ folder: state, env: ["EDITOR"], sbx });
  const name = sandboxOf(claudeCommand(claude, state));
  const session = spawn(
    `${claudeCommand(claude, state)} --model haiku 'Say hi.'`,
    { shell: "/bin/sh", cwd: state, detached: true, stdio: "ignore" },
  );
  const exited = new Promise<number | null>((done) => session.on("exit", done));
  await vi.waitFor(
    () => expect(existsSync(join(state, "session"))).toBe(true),
    {
      timeout: 10_000,
    },
  );

  const started = calls().find((call) => call.startsWith("exec -it "))!;
  const pid = /(\/tmp\/stelis-session-\S+)/.exec(started)![1];
  expect(started).toBe(
    `exec -it -w ${state} -e STELIS_URL -e STELIS_TOKEN -e STELIS_RUN_ID -e STELIS_CHANNEL_ID -e STELIS_CORRELATION_ID -e EDITOR ${name} sh -c echo $$ > "$0"; exec sh "$@" ${pid} ${SHIPPED}/start.sh --model haiku Say hi.`,
  );

  process.kill(-session.pid!, "SIGTERM");

  expect(await exited).toBe(143);
  expect(calls().at(-1)).toBe(
    `exec ${name} sh -c kill "$(cat "$0")"; rm -f "$0" ${pid}`,
  );
});

test("in the sandbox, a session resumes a conversation that is there and starts one under the same id when it is not", () => {
  const home = join(state, "home");
  const bin = join(state, "bin");
  mkdirSync(join(home, ".claude", "projects", "-work"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(home, ".claude", "projects", "-work", "known.jsonl"), "");
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > ${state}/claude\n`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  const started = (...args: string[]) => {
    execFileSync("sh", [join(SCRIPTS, "start.sh"), ...args], {
      cwd: state,
      env: { HOME: home, PATH: `${bin}:${process.env["PATH"]}` },
    });
    return readFileSync(join(state, "claude"), "utf8").trim().split("\n");
  };

  expect(started("--model", "haiku", "--resume", "known", "Go on.")).toEqual([
    "--model",
    "haiku",
    "--resume",
    "known",
    "Go on.",
  ]);
  expect(started("--model", "haiku", "--resume", "gone", "Go on.")).toEqual([
    "--model",
    "haiku",
    "--session-id",
    "gone",
    "Go on.",
  ]);
  expect(started("--session-id", "new", "Start.")).toEqual([
    "--session-id",
    "new",
    "Start.",
  ]);
});

const hasJq = spawnSync("jq", ["--version"]).status === 0;

test.skipIf(!hasJq)(
  "in the sandbox, a session in a repository or one of its worktrees starts with the repository trusted, and one outside a repository with its folder trusted",
  () => {
    const home = join(state, "home");
    const bin = join(state, "bin");
    const main = join(state, "team", "repos", "app", "main");
    const copy = join(state, "team", "repos", "app", "pr-1");
    mkdirSync(home);
    mkdirSync(bin);
    mkdirSync(main, { recursive: true });
    writeFileSync(join(bin, "claude"), "#!/bin/sh\n");
    chmodSync(join(bin, "claude"), 0o755);
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args],
        { cwd, stdio: "ignore" },
      );
    git(main, "init");
    git(main, "commit", "--allow-empty", "-m", "start");
    git(main, "worktree", "add", copy);
    const config = join(home, ".claude.json");
    const start = (cwd: string) =>
      execFileSync("sh", [join(SCRIPTS, "start.sh")], {
        cwd,
        env: { HOME: home, PATH: `${bin}:${process.env["PATH"]}` },
      });

    start(join(state, "team"));
    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({
      projects: { [join(state, "team")]: { hasTrustDialogAccepted: true } },
    });

    writeFileSync(
      config,
      JSON.stringify({
        userID: "u",
        projects: { [main]: { allowedTools: [] } },
      }),
    );
    start(copy);

    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({
      userID: "u",
      projects: {
        [main]: { allowedTools: [], hasTrustDialogAccepted: true },
        [copy]: { hasTrustDialogAccepted: true },
      },
    });
    expect(statSync(config).mode & 0o777).toBe(0o600);
  },
);

test("the scripts a session runs ship with the package", () => {
  expect(readdirSync(SHIPPED).sort()).toEqual(readdirSync(SCRIPTS).sort());
});
