// Reads one file out of a zip, for fetch-node.mjs. The same code on every OS: macOS and Windows have a `tar`
// that opens zips, but Linux's doesn't, and Git for Windows can put a Linux-style one first on PATH.
// Only what nodejs.org's zips use: stored or deflated entries, no encryption, no ZIP64 (over 4 GB).
import { crc32, inflateRawSync } from "node:zlib";

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;

/** Where the closing record starts. It is last, but an archive comment of any length up to 64 KB can follow it. */
function findEnd(zip) {
  for (let at = zip.length - END_SIZE; at >= Math.max(0, zip.length - END_SIZE - MAX_COMMENT); at--) {
    if (zip.readUInt32LE(at) === END_OF_DIRECTORY) return at;
  }
  throw new Error("not a zip file");
}

/** The bytes of the file called `name` (forward slashes, as zips store it) in `zip`, checked against the zip's own CRC. */
export function readZipEntry(zip, name) {
  const end = findEnd(zip);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== DIRECTORY_ENTRY) throw new Error("the zip's directory is damaged");
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString("utf-8", at + 46, at + 46 + nameLength) === name) return readData(zip, at, name);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`${name} is not in the zip`);
}

function readData(zip, entry, name) {
  const method = zip.readUInt16LE(entry + 10);
  const crc = zip.readUInt32LE(entry + 16);
  const packedSize = zip.readUInt32LE(entry + 20);
  const local = zip.readUInt32LE(entry + 42);
  if (zip.readUInt32LE(local) !== LOCAL_ENTRY) throw new Error(`${name}: the zip's entry is damaged`);
  // The local header repeats the name and has extra fields of its own, whose length can differ from the directory's.
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const packed = zip.subarray(start, start + packedSize);
  if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported compression method ${method}`);
  const data = method === 8 ? inflateRawSync(packed) : packed;
  if (crc32(data) !== crc) throw new Error(`${name}: checksum mismatch inside the zip`);
  return data;
}
