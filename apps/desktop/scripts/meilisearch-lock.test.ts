import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { binaryName, downloadUrl, validateLock } from "./meilisearch-lock.mjs";

const good = {
  repository: "meilisearch/meilisearch",
  version: "v1.53.1",
  assets: {
    "mac-arm64": { name: "meilisearch-macos-apple-silicon", sha256: "a".repeat(64), size: 10 },
  },
};

describe("meilisearch.lock.json", () => {
  it("the committed lock is valid, covers macOS, Linux and Windows, and pins only community builds", () => {
    const lock = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../meilisearch.lock.json"), "utf-8"));

    expect(validateLock(lock)).toEqual([]);
    expect(Object.keys(lock.assets).sort()).toEqual(["linux-x64", "mac-arm64", "mac-x64", "win-x64"]);
    for (const asset of Object.values<{ name: string }>(lock.assets)) {
      expect(asset.name).not.toMatch(/enterprise/i);
    }
  });

  it("accepts a well-formed lock", () => {
    expect(validateLock(good)).toEqual([]);
  });

  it("accepts the Linux x64 build", () => {
    const lock = structuredClone(good);
    Object.assign(lock.assets, { "linux-x64": { name: "meilisearch-linux-amd64", sha256: "b".repeat(64), size: 10 } });

    expect(validateLock(lock)).toEqual([]);
    expect(downloadUrl(lock, "linux-x64")).toBe(
      "https://github.com/meilisearch/meilisearch/releases/download/v1.53.1/meilisearch-linux-amd64",
    );
  });

  it("accepts the Windows x64 build, which is an .exe", () => {
    const lock = structuredClone(good);
    Object.assign(lock.assets, { "win-x64": { name: "meilisearch-windows-amd64.exe", sha256: "c".repeat(64), size: 10 } });

    expect(validateLock(lock)).toEqual([]);
    expect(downloadUrl(lock, "win-x64")).toBe(
      "https://github.com/meilisearch/meilisearch/releases/download/v1.53.1/meilisearch-windows-amd64.exe",
    );
  });

  it("refuses another system's build under the Windows key, and the Windows build under another", () => {
    const lock = structuredClone(good);
    Object.assign(lock.assets, { "win-x64": { name: "meilisearch-linux-amd64", sha256: "c".repeat(64), size: 10 } });
    lock.assets["mac-arm64"].name = "meilisearch-windows-amd64.exe";

    const problems = validateLock(lock).join("\n");
    expect(problems).toMatch(/win-x64: meilisearch-linux-amd64 is not a build for this platform/);
    expect(problems).toMatch(/mac-arm64: meilisearch-windows-amd64\.exe is not a build for this platform/);
  });

  it("refuses the Enterprise Edition's Windows build too", () => {
    const lock = structuredClone(good);
    Object.assign(lock.assets, { "win-x64": { name: "meilisearch-enterprise-windows-amd64.exe", sha256: "c".repeat(64), size: 10 } });

    expect(validateLock(lock).join("\n")).toMatch(/Enterprise Edition/);
  });

  it("saves the binary under the name each system runs", () => {
    expect(["mac-arm64", "mac-x64", "linux-x64", "win-x64"].map(binaryName)).toEqual([
      "meilisearch",
      "meilisearch",
      "meilisearch",
      "meilisearch.exe",
    ]);
  });

  it("refuses an Enterprise Edition asset, which isn't allowed in production", () => {
    const lock = structuredClone(good);
    lock.assets["mac-arm64"].name = "meilisearch-enterprise-macos-apple-silicon";

    expect(validateLock(lock).join("\n")).toMatch(/Enterprise Edition/);
  });

  it.each([
    ["a missing checksum", (l: typeof good) => void (l.assets["mac-arm64"].sha256 = "")],
    ["an uppercase checksum", (l: typeof good) => void (l.assets["mac-arm64"].sha256 = "A".repeat(64))],
    ["a bad version", (l: typeof good) => void (l.version = "latest")],
    ["another repository", (l: typeof good) => void (l.repository = "someone/else")],
    ["an unknown platform", (l: typeof good) => void Object.assign(l.assets, { "win-arm64": l.assets["mac-arm64"] })],
    ["no assets", (l: typeof good) => void (l.assets = {} as typeof good.assets)],
  ])("rejects %s", (_name, mutate) => {
    const lock = structuredClone(good);
    mutate(lock);

    expect(validateLock(lock).length).toBeGreaterThan(0);
  });

  it("builds the official GitHub release URL", () => {
    expect(downloadUrl(good, "mac-arm64")).toBe(
      "https://github.com/meilisearch/meilisearch/releases/download/v1.53.1/meilisearch-macos-apple-silicon",
    );
  });
});
