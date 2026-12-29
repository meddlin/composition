import { describe, expect, it } from "vitest";
import { readZipEntry } from "./zip.mjs";

// Made by Info-ZIP, not by this code: node-v1-win-x64/{node.exe (deflated), LICENSE (stored)}, extra fields that are longer in
// the local headers than in the directory, and the archive comment "a comment".
const FIXTURE = [
  "UEsDBAoAAAAAADWNnV0AAAAAAAAAAAAAAAAQABwAbm9kZS12MS13aW4teDY0L1VUCQADNUU0azVFNGt1eAsAAQT1AQAABAAAAABQSwMEFAAAAAgANY2d",
  "XWVsFVcYAAAAVAEAABgAHABub2RlLXYxLXdpbi14NjQvbm9kZS5leGVVVAkAAzVFNGs1RTRrdXgLAAEE9QEAAAQAAAAAKyhKLUnNS1HIy09J1UutSFUo",
  "GBWgVAAAUEsDBAoAAAAAADWNnV0gpr7KAwAAAAMAAAAXABwAbm9kZS12MS13aW4teDY0L0xJQ0VOU0VVVAkAAzVFNGs1RTRrdXgLAAEE9QEAAAQAAAAA",
  "TUlUUEsBAh4DCgAAAAAANY2dXQAAAAAAAAAAAAAAABAAGAAAAAAAAAAQAO1BAAAAAG5vZGUtdjEtd2luLXg2NC9VVAUAAzVFNGt1eAsAAQT1AQAABAAA",
  "AABQSwECHgMUAAAACAA1jZ1dZWwVVxgAAABUAQAAGAAYAAAAAAABAAAApIFKAAAAbm9kZS12MS13aW4teDY0L25vZGUuZXhlVVQFAAM1RTRrdXgLAAEE",
  "9QEAAAQAAAAAUEsBAh4DCgAAAAAANY2dXSCmvsoDAAAAAwAAABcAGAAAAAAAAQAAAKSBtAAAAG5vZGUtdjEtd2luLXg2NC9MSUNFTlNFVVQFAAM1RTRr",
  "dXgLAAEE9QEAAAQAAAAAUEsFBgAAAAADAAMAEQEAAAgBAAAJAGEgY29tbWVudA==",
].join("");
const fixture = () => Buffer.from(FIXTURE, "base64");

describe("readZipEntry", () => {
  it("reads a deflated file and a stored one", () => {
    expect(readZipEntry(fixture(), "node-v1-win-x64/node.exe").toString()).toBe("pretend node.exe ".repeat(20));
    expect(readZipEntry(fixture(), "node-v1-win-x64/LICENSE").toString()).toBe("MIT");
  });

  it("says so when the file isn't there", () => {
    expect(() => readZipEntry(fixture(), "node-v1-win-x64/bin/node")).toThrow(/bin\/node is not in the zip/);
  });

  it("refuses contents that don't match the zip's own checksum", () => {
    const zip = fixture();
    zip[zip.indexOf("MIT")] = "X".charCodeAt(0);

    expect(() => readZipEntry(zip, "node-v1-win-x64/LICENSE")).toThrow(/checksum mismatch/);
  });

  it("refuses something that isn't a zip", () => {
    expect(() => readZipEntry(Buffer.from("<html>Not found</html>".repeat(5)), "node.exe")).toThrow(/not a zip file/);
    expect(() => readZipEntry(Buffer.alloc(0), "node.exe")).toThrow(/not a zip file/);
  });
});
