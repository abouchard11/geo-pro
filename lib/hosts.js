import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { homeDir } from "./record.js";

export const HOSTS = ["claude", "hermes", "grok"];

export function skillsDest(host, profile) {
  const home = homeDir();
  if (host === "claude") return join(home, ".claude", "skills");
  if (host === "hermes") {
    if (profile) return join(home, ".hermes", "profiles", profile, "skills");
    return join(home, ".hermes", "skills");
  }
  if (host === "grok") return join(home, ".geo-pro", "grok", "skills");
  throw new Error(`unknown host: ${host} (use claude|hermes|grok)`);
}

export function grokCardsDest() {
  return join(homeDir(), ".geo-pro", "grok");
}

export function staffDest() {
  return join(homeDir(), ".geo-pro", "staff-bundles");
}

function findNamedDir(root, name) {
  const direct = join(root, name);
  if (existsSync(direct) && statSync(direct).isDirectory()) return direct;
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const nested = join(root, ent.name, name);
    if (existsSync(nested) && statSync(nested).isDirectory()) return nested;
  }
  return null;
}

/** A folder the pack zip has to contain. */
export function packDir(root, name) {
  const dir = findNamedDir(root, name);
  if (!dir) throw new Error(`the pack zip has no ${name}/`);
  return dir;
}

function copyDirContents(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const ent of readdirSync(src, { withFileTypes: true })) {
    cpSync(join(src, ent.name), join(dest, ent.name), { recursive: true });
  }
}

export function placeSkills(skills, host, profile) {
  const dest = skillsDest(host, profile);
  copyDirContents(skills, dest);
  return dest;
}

export function placeStaff(staff, host) {
  const dest = staffDest();
  mkdirSync(dest, { recursive: true });
  cpSync(staff, dest, { recursive: true });

  let grok = null;
  const grokSrc = join(staff, "grok");
  if (host === "grok" && existsSync(grokSrc)) {
    grok = grokCardsDest();
    mkdirSync(grok, { recursive: true });
    cpSync(grokSrc, grok, { recursive: true });
  }
  return { dest, grok };
}
