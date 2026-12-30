// Checks a command line tool staged by stage-cli.mjs the way a user's machine will run it.
//
//   node scripts/check-staged-cli.mjs win-x64 [--scratch <folder>]
//
// Only for this machine's own platform. It copies resources/cli/<platform>/ into a scratch folder (the system's
// temp folder unless given one), so that nothing can come from this repo's node_modules, then from another folder
// and with no Node on the PATH:
//   - runs `composition --version` through the launcher, by name;
//   - loads the native modules on the bundled Node: a SQLite write, and a frame drawn by OpenTUI's library.
// It doesn't start the terminal app itself, which needs a real terminal.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [platform, flag, folder] = process.argv.slice(2);
const windows = process.platform === "win32";

function fail(message) {
  console.error(`check-staged-cli: ${message}`);
  process.exitCode = 1;
}

/** Runs on the bundled Node, from the copy's app/ folder. */
const PROBE = `
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const app = realpathSync(process.cwd());
const inside = (file) => { if (path.relative(app, realpathSync(file)).startsWith("..")) throw new Error(file + " is not the staged copy"); };
const require = createRequire(path.join(app, "package.json"));
inside(require.resolve("better-sqlite3"));
const db = new (require("better-sqlite3"))(":memory:");
db.exec("create table t(x); insert into t values (1), (2)");
if (db.prepare("select count(*) as n from t").get().n !== 2) throw new Error("SQLite lost a row");
inside(fileURLToPath(import.meta.resolve("@opentui/core")));
const { createTestRenderer } = await import("@opentui/core/testing");
const { renderer, renderOnce, captureCharFrame } = await createTestRenderer({ width: 40, height: 6 });
await renderOnce();
if (captureCharFrame().length < 40 * 6) throw new Error("OpenTUI drew no frame");
renderer.destroy();
console.log("native modules ok on Node " + process.version);
process.exit(0);
`;

function check(copy, elsewhere) {
  const bin = windows ? path.join(copy, "bin") : copy;
  const node = path.join(copy, windows ? "composition-node.exe" : "node");
  const systemPath = windows ? path.join(process.env.SystemRoot, "System32") : "/usr/bin:/bin";
  const env = { PATH: `${bin}${path.delimiter}${systemPath}`, ...(windows ? { SystemRoot: process.env.SystemRoot, PATHEXT: ".COM;.EXE;.BAT;.CMD" } : {}) };
  const shell = windows ? [path.join(systemPath, "cmd.exe"), ["/d", "/c", "composition --version"]] : ["/bin/sh", ["-c", "composition --version"]];

  const expected = JSON.parse(fs.readFileSync(path.join(desktopDir, "..", "cli", "package.json"), "utf-8")).version;
  const version = spawnSync(shell[0], shell[1], { cwd: elsewhere, env, encoding: "utf-8" });
  if (version.status !== 0 || version.stdout.trim() !== expected) {
    return fail(`composition --version gave ${JSON.stringify(version.stdout)}, exit ${version.status}, expected ${expected}. ${version.stderr ?? version.error}`);
  }
  console.log(`${platform}: composition --version is ${expected}`);

  const native = spawnSync(node, ["--disable-warning=ExperimentalWarning", "--input-type=module", "--eval", PROBE], { cwd: path.join(copy, "app"), env, encoding: "utf-8" });
  if (native.status !== 0) return fail(`the native modules don't load (exit ${native.status}). ${native.stderr || native.error}`);
  console.log(`${platform}: ${native.stdout.trim()}`);
}

const staged = path.join(desktopDir, "resources", "cli", platform ?? "");
if (!platform || (flag && (flag !== "--scratch" || !folder))) fail("usage: check-staged-cli.mjs <platform> [--scratch <folder>]");
else if (!fs.existsSync(path.join(staged, "app"))) fail(`resources/cli/${platform} is missing. Run \`pnpm stage:cli ${platform}\`.`);
else {
  if (folder) fs.mkdirSync(folder, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(folder ? path.resolve(folder) : os.tmpdir(), "composition-cli-"));
  try {
    const copy = path.join(scratch, "Composition (x86) & co", "cli");
    const elsewhere = path.join(scratch, "else where");
    fs.mkdirSync(elsewhere);
    fs.cpSync(staged, copy, { recursive: true });
    check(copy, elsewhere);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
}
