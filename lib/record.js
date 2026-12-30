import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export function homeDir() {
  return process.env.GEO_PRO_HOME || process.env.HOME || homedir();
}

export function recordPath() {
  return join(homeDir(), ".geo-pro", "installed.json");
}

export function damagedRecord() {
  return new Error(`${recordPath()} is damaged. Delete it and run install again.`);
}

/** The last install, or null when there is none. A damaged file is an error, never "none". */
export function readRecord() {
  let text;
  try {
    text = readFileSync(recordPath(), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  try {
    const rec = JSON.parse(text);
    if (typeof rec.version === "string" && typeof rec.host === "string") return rec;
  } catch {
    // Not JSON, or not an object: the same problem to the user.
  }
  throw damagedRecord();
}

export function writeRecord(record) {
  const path = recordPath();
  mkdirSync(dirname(path), { recursive: true });
  const body = {
    version: record.version,
    host: record.host,
    staff: Boolean(record.staff),
    profile: record.profile ?? null,
    installedAt: record.installedAt ?? new Date().toISOString(),
  };
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
  return body;
}
