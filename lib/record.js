import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export function homeDir() {
  return process.env.GEO_PRO_HOME || process.env.HOME || homedir();
}

export function recordPath() {
  return join(homeDir(), ".geo-pro", "installed.json");
}

export function licenseDigest(key) {
  return createHash("sha256").update(String(key).trim(), "utf8").digest("hex");
}

export function readRecord() {
  try {
    const raw = JSON.parse(readFileSync(recordPath(), "utf8"));
    if (!raw || typeof raw !== "object") return null;
    return raw;
  } catch {
    return null;
  }
}

export function writeRecord(record) {
  const path = recordPath();
  mkdirSync(dirname(path), { recursive: true });
  const body = {
    version: record.version,
    licenseDigest: record.licenseDigest,
    host: record.host,
    staff: Boolean(record.staff),
    profile: record.profile ?? null,
    installedAt: record.installedAt ?? new Date().toISOString(),
  };
  if (typeof body.licenseDigest !== "string" || /MDGP-/i.test(JSON.stringify(body))) {
    throw new Error("refusing to write a record that looks like a license key");
  }
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
  return body;
}
