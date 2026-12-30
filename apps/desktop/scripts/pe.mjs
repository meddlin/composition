// Reads which processor a Windows program or library is built for, for stage-cli.mjs. Reading the header
// ourselves works on every OS, so a Windows CLI is checked wherever it is staged.
import fs from "node:fs";

/** The PE "machine" field of 64-bit Intel and AMD. */
export const PE_X64 = 0x8664;

const NAMES = { 0x14c: "x86", [PE_X64]: "x64", 0xaa64: "arm64" };

/** Where the MZ header keeps the offset of the PE header. */
const PE_OFFSET_AT = 0x3c;

/** The machine field in `header`, the start of a file; null if it isn't a PE file (.exe, .dll, .node on Windows). */
export function peMachine(header) {
  if (header.length < PE_OFFSET_AT + 4 || header.toString("latin1", 0, 2) !== "MZ") return null;
  const at = header.readUInt32LE(PE_OFFSET_AT);
  if (header.length < at + 6 || header.toString("latin1", at, at + 4) !== "PE\0\0") return null;
  return header.readUInt16LE(at + 4);
}

/** The same for a file, of which only the first 4 KB are read: the PE header follows a short DOS stub. */
export function peMachineOf(file) {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(4096);
    return peMachine(header.subarray(0, fs.readSync(fd, header, 0, header.length, 0)));
  } finally {
    fs.closeSync(fd);
  }
}

/** A machine field in words, for an error message. */
export function machineName(machine) {
  if (machine === null) return "not a Windows program";
  return NAMES[machine] ?? `machine 0x${machine.toString(16)}`;
}
