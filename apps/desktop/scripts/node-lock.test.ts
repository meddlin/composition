import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assetName, binaryName, downloadUrl, validateLock } from "./node-lock.mjs";

const good = {
  version: "v26.12.0",
  assets: {
    "mac-arm64": { name: "node-v26.12.0-darwin-arm64.tar.gz", sha256: "a".repeat(64), size: 10 },
  },
};

describe("node.lock.json", () => {
  it("the committed lock is valid, covers both Mac architectures, Linux x64 and Windows x64, and satisfies the CLI's engines", () => {
    const lock = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../node.lock.json"), "utf-8"));
    const cli = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../cli/package.json"), "utf-8"));

    expect(validateLock(lock)).toEqual([]);
    expect(Object.keys(lock.assets).sort()).toEqual(["linux-x64", "mac-arm64", "mac-x64", "win-x64"]);
    // engines.node is ">=26.10": the bundled Node must be at least that.
    const [major, minor] = cli.engines.node.replace(/^>=/, "").split(".").map(Number);
    const [lockMajor, lockMinor] = lock.version.slice(1).split(".").map(Number);
    expect(lockMajor > major || (lockMajor === major && lockMinor >= minor)).toBe(true);
  });

  it("accepts a well-formed lock", () => {
    expect(validateLock(good)).toEqual([]);
  });

  it("names a Linux tarball linux, not darwin", () => {
    const linux = { ...structuredClone(good), assets: { "linux-x64": { name: "node-v26.12.0-linux-x64.tar.gz", sha256: "a".repeat(64), size: 10 } } };
    expect(validateLock(linux)).toEqual([]);

    linux.assets["linux-x64"].name = "node-v26.12.0-darwin-x64.tar.gz";
    expect(validateLock(linux).join("\n")).toMatch(/must be node-v26\.12\.0-linux-x64\.tar\.gz/);
  });

  it("takes Windows' zip, not a tarball", () => {
    const windows = { ...structuredClone(good), assets: { "win-x64": { name: "node-v26.12.0-win-x64.zip", sha256: "a".repeat(64), size: 10 } } };
    expect(validateLock(windows)).toEqual([]);
    expect(downloadUrl(windows, "win-x64")).toBe("https://nodejs.org/dist/v26.12.0/node-v26.12.0-win-x64.zip");

    windows.assets["win-x64"].name = "node-v26.12.0-win-x64.tar.gz";
    expect(validateLock(windows).join("\n")).toMatch(/must be node-v26\.12\.0-win-x64\.zip/);
  });

  it("saves the runtime under the name each system runs", () => {
    expect(["mac-arm64", "mac-x64", "linux-x64", "win-x64"].map(binaryName)).toEqual(["node", "node", "node", "node.exe"]);
  });

  it("refuses a Node older than the one that has node:ffi switched on", () => {
    const lock = { ...structuredClone(good), version: "v26.9.0" };
    lock.assets["mac-arm64"].name = "node-v26.9.0-darwin-arm64.tar.gz";

    expect(validateLock(lock).join("\n")).toMatch(/older than the 26\.10\.0/);
  });

  it.each([
    ["a missing checksum", (l: typeof good) => void (l.assets["mac-arm64"].sha256 = "")],
    ["an uppercase checksum", (l: typeof good) => void (l.assets["mac-arm64"].sha256 = "A".repeat(64))],
    ["a bad version", (l: typeof good) => void (l.version = "latest")],
    ["an asset for another version", (l: typeof good) => void (l.assets["mac-arm64"].name = "node-v26.11.0-darwin-arm64.tar.gz")],
    ["an asset for another architecture", (l: typeof good) => void (l.assets["mac-arm64"].name = "node-v26.12.0-darwin-x64.tar.gz")],
    ["an unknown platform", (l: typeof good) => void Object.assign(l.assets, { "win-arm64": l.assets["mac-arm64"] })],
    ["no assets", (l: typeof good) => void (l.assets = {} as typeof good.assets)],
  ])("rejects %s", (_name, mutate) => {
    const lock = structuredClone(good);
    mutate(lock);

    expect(validateLock(lock).length).toBeGreaterThan(0);
  });

  it("builds the official nodejs.org URL", () => {
    expect(downloadUrl(good, "mac-arm64")).toBe("https://nodejs.org/dist/v26.12.0/node-v26.12.0-darwin-arm64.tar.gz");
    expect(assetName("v26.12.0", "linux-x64")).toBe("node-v26.12.0-linux-x64.tar.gz");
  });
});
