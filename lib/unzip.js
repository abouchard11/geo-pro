import { inflateRawSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

function safeJoin(root, name) {
  const normalized = name.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`refusing absolute zip path: ${name}`);
  }
  const resolved = resolve(root, normalized);
  const rootResolved = resolve(root);
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + sep)) {
    throw new Error(`zip path traversal: ${name}`);
  }
  return resolved;
}

/**
 * Minimal unzip: store (0) + deflate (8). No zip64, no data descriptors.
 * @param {Buffer} buf
 * @param {string} destRoot
 * @returns {string[]} written file paths
 */
export function unzipBuffer(buf, destRoot) {
  const root = resolve(destRoot);
  mkdirSync(root, { recursive: true });
  const written = [];
  let offset = 0;

  while (offset + 4 <= buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig === CENTRAL || sig === END) break;
    if (sig !== LOCAL) {
      throw new Error("invalid zip (bad local file header)");
    }
    const flags = buf.readUInt16LE(offset + 6);
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    if (flags & 0x8) {
      throw new Error("zip data descriptors are not supported");
    }
    const nameStart = offset + 30;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error(`truncated zip entry: ${name}`);
    }
    const data = buf.subarray(dataStart, dataEnd);
    offset = dataEnd;

    if (!name || name.endsWith("/")) {
      if (name) mkdirSync(safeJoin(root, name), { recursive: true });
      continue;
    }

    const outPath = safeJoin(root, name);
    mkdirSync(dirname(outPath), { recursive: true });
    let out;
    if (method === 0) {
      out = data;
    } else if (method === 8) {
      out = inflateRawSync(data);
    } else {
      throw new Error(`unsupported zip method ${method} for ${name}`);
    }
    writeFileSync(outPath, out);
    written.push(outPath);
  }

  if (written.length === 0) {
    throw new Error("zip contained no files");
  }
  return written;
}
