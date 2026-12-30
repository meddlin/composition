import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { machineName, PE_X64, peMachine, peMachineOf } from "./pe.mjs";

/** The start of a Windows program: "MZ", the PE header's offset at 0x3c, and there "PE\0\0" and the machine. */
function header(machine: number, at = 0x80) {
  const bytes = Buffer.alloc(at + 24);
  bytes.write("MZ", 0, "latin1");
  bytes.writeUInt32LE(at, 0x3c);
  bytes.write("PE\0\0", at, "latin1");
  bytes.writeUInt16LE(machine, at + 4);
  return bytes;
}

describe("peMachine", () => {
  it("reads the processor, wherever the PE header starts", () => {
    expect(peMachine(header(0x8664))).toBe(PE_X64);
    expect(peMachine(header(0x8664, 0x118))).toBe(PE_X64);
    expect(peMachine(header(0xaa64))).toBe(0xaa64);
  });

  it.each([
    ["a Linux library", Buffer.concat([Buffer.from("\x7fELF", "latin1"), Buffer.alloc(200)])],
    ["a Mac library", Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.alloc(200)])],
    ["an old DOS program", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)])],
    ["a PE offset past the end", header(0x8664).subarray(0, 0x80)],
    ["an empty file", Buffer.alloc(0)],
  ])("is null for %s", (_name, bytes) => {
    expect(peMachine(bytes)).toBeNull();
  });

  it("names what it found", () => {
    expect([PE_X64, 0xaa64, 0x14c, 0x1234, null].map(machineName)).toEqual(["x64", "arm64", "x86", "machine 0x1234", "not a Windows program"]);
  });
});

describe("peMachineOf", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "composition-pe-"));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reads a file, and one shorter than a header", () => {
    fs.writeFileSync(path.join(dir, "a.dll"), Buffer.concat([header(0x8664), Buffer.alloc(10_000)]));
    fs.writeFileSync(path.join(dir, "short.dll"), "MZ");

    expect(peMachineOf(path.join(dir, "a.dll"))).toBe(PE_X64);
    expect(peMachineOf(path.join(dir, "short.dll"))).toBeNull();
  });
});
