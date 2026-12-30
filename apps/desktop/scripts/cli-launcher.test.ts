import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const launcher = path.resolve(__dirname, "../cli/composition.cmd");

describe("cli/composition.cmd", () => {
  it("is plain ASCII with CRLF line endings, which cmd.exe needs", () => {
    const text = fs.readFileSync(launcher, "latin1");

    expect(text).not.toMatch(/[^\r\n\x20-\x7e]/);
    expect(text.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
  });
});

// The real launcher in the installed app's layout, with a stand-in for the CLI that reports what it was given.
describe.runIf(process.platform === "win32")("cli/composition.cmd, run by cmd.exe", () => {
  let scratch: string;
  let resources: string;
  let bin: string;
  let elsewhere: string;

  beforeAll(() => {
    // The real path: the temp folder's name can be spelled with other capitals, or in its short form.
    scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "composition-launcher-")));
    // Everything a user's folder name may hold that means something to cmd.exe.
    resources = path.join(scratch, "Zoë 日本 (x86) & 100% co!", "resources");
    bin = path.join(resources, "cli", "bin");
    elsewhere = path.join(scratch, "some where");
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.join(resources, "cli", "app", "bin"), { recursive: true });
    fs.mkdirSync(path.join(resources, "meilisearch"));
    fs.mkdirSync(elsewhere);
    fs.copyFileSync(launcher, path.join(bin, "composition.cmd"));
    fs.copyFileSync(process.execPath, path.join(resources, "cli", "composition-node.exe"));
    fs.writeFileSync(path.join(resources, "meilisearch", "meilisearch.exe"), "");
    fs.writeFileSync(
      path.join(resources, "cli", "app", "bin", "composition.mjs"),
      `const args = process.argv.slice(2);
       console.log(JSON.stringify({ args, exe: process.execPath, cwd: process.cwd(), meili: process.env.COMPOSITION_MEILI_BIN }));
       if (args[0] === "exit") process.exit(Number(args[1]));`,
    );
  });
  afterAll(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));

  /** Runs a line as typed at a cmd.exe prompt in another folder, with the launcher's folder on the PATH and nothing else of ours. */
  function type(line: string, env: Record<string, string> = {}) {
    const system = process.env.SystemRoot ?? "C:\\Windows";
    const result = spawnSync(path.join(system, "System32", "cmd.exe"), ["/d", "/s", "/c", `"${line}"`], {
      cwd: elsewhere,
      encoding: "utf-8",
      windowsVerbatimArguments: true,
      env: { SystemRoot: system, PATHEXT: ".COM;.EXE;.BAT;.CMD", PATH: `${bin};${path.join(system, "System32")}`, ...env },
    });
    return { status: result.status, stderr: result.stderr, stdout: result.stdout, told: () => JSON.parse(result.stdout.split(/\r?\n/)[0]) };
  }

  it.each([
    ["by name", () => "composition"],
    ["by name in quotes", () => `"composition"`],
    ["by its full path", () => `"${path.join(bin, "composition.cmd")}"`],
  ])("finds its own Node and CLI when called %s, and keeps the caller's folder", (_how, command) => {
    const run = type(command());

    expect(run.stderr).toBe("");
    expect(run.told()).toMatchObject({ args: [], exe: path.join(resources, "cli", "composition-node.exe"), cwd: elsewhere });
  });

  it.each([
    ["words and spaces", `one "two three"`, ["one", "two three"]],
    ["an empty argument", `a "" b`, ["a", "", "b"]],
    ["characters cmd.exe treats as its own, in quotes", `"a&b" "c|d" "e^f" "<g>" "(h)"`, ["a&b", "c|d", "e^f", "<g>", "(h)"]],
    ["percent and exclamation marks", `100% !x! "50% off!"`, ["100%", "!x!", "50% off!"]],
    ["other alphabets", `Zoë "日本 語" 🎉`, ["Zoë", "日本 語", "🎉"]],
    ["a Windows folder", `"C:\\My Notes\\file.md" C:\\x\\`, ["C:\\My Notes\\file.md", "C:\\x\\"]],
    ["more than nine", "1 2 3 4 5 6 7 8 9 10 11", ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]],
  ])("passes on %s", (_what, typed, args) => {
    expect(type(`composition ${typed}`).told().args).toEqual(args);
  });

  it.each([0, 1, 7, 255])("returns the exit code %i", (code) => {
    expect(type(`composition exit ${code}`).status).toBe(code);
  });

  it("stops a `&&` chain when the CLI fails", () => {
    expect(type("composition exit 3 && echo CONTINUED").stdout).not.toContain("CONTINUED");
    expect(type("composition exit 0 && echo CONTINUED").stdout).toContain("CONTINUED");
  });

  it("points search at the app's Meilisearch, unless the user chose one, and leaves the caller's environment alone", () => {
    expect(path.resolve(type("composition").told().meili)).toBe(path.join(resources, "meilisearch", "meilisearch.exe"));
    expect(type("composition", { COMPOSITION_MEILI_BIN: "D:\\mine.exe" }).told().meili).toBe("D:\\mine.exe");
    expect(type("composition & set COMPOSITION").stdout).not.toContain("COMPOSITION_MEILI_BIN=");
  });
});
