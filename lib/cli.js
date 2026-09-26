import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyLicense, downloadPack } from "./api.js";
import { HOSTS, placeSkills, placeStaff } from "./hosts.js";
import { licenseDigest, readRecord, writeRecord } from "./record.js";
import { unzipBuffer } from "./unzip.js";

const SUPPORT = "support@midnightdev.dev";
const LICENSE_RE = /^MDGP-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/;

export function parseArgs(argv) {
  const out = {
    command: null,
    license: null,
    host: "claude",
    staff: false,
    profile: null,
    help: false,
  };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith("-")) {
    out.command = rest.shift();
  }
  while (rest.length) {
    const a = rest.shift();
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--staff") out.staff = true;
    else if (a === "--license" || a === "-l") out.license = rest.shift() ?? "";
    else if (a.startsWith("--license=")) out.license = a.slice("--license=".length);
    else if (a === "--host") out.host = rest.shift() ?? "";
    else if (a.startsWith("--host=")) out.host = a.slice("--host=".length);
    else if (a === "--profile") out.profile = rest.shift() ?? "";
    else if (a.startsWith("--profile=")) out.profile = a.slice("--profile=".length);
    else {
      throw new Error(`unknown flag: ${a}`);
    }
  }
  return out;
}

export function helpText() {
  return `geo-pro — install Midnight GEO Pro Pack from a license key

Usage:
  npx geo-pro install --license MDGP-XXXX-XXXX-XXXX-XXXX [--host claude|hermes|grok] [--staff]
  npx geo-pro update  --license MDGP-XXXX-XXXX-XXXX-XXXX
  npx geo-pro status  --license MDGP-XXXX-XXXX-XXXX-XXXX

Until the package is on npm:
  npx github:abouchard11/geo-pro -- install --license MDGP-…

The license is sent only to https://midnightdev.dev over HTTPS.
It is never written to disk (only a sha256 digest).

Support: ${SUPPORT}
`;
}

function requireLicense(key) {
  const trimmed = String(key || "").trim().toUpperCase();
  if (!LICENSE_RE.test(trimmed)) {
    throw new Error("missing or invalid --license (expected MDGP-XXXX-XXXX-XXXX-XXXX)");
  }
  return trimmed;
}

function requireHost(host) {
  const h = String(host || "claude").toLowerCase();
  if (!HOSTS.includes(h)) {
    throw new Error(`unknown --host ${host} (use ${HOSTS.join("|")})`);
  }
  return h;
}

function withExtracted(buffer, fn) {
  const dir = mkdtempSync(join(tmpdir(), "geo-pro-"));
  try {
    unzipBuffer(buffer, dir);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function nextSteps({ host, dest, staff, profile }) {
  const lines = [
    "",
    `Installed skills → ${dest}`,
    "",
    "Next:",
  ];
  if (host === "claude") {
    lines.push("  Open Claude Code and run /geo yourdomain.com");
  } else if (host === "hermes") {
    lines.push("  hermes skills list");
    if (profile) lines.push(`  hermes -p ${profile} setup`);
  } else {
    lines.push(`  Grok cards (if --staff): ~/.geo-pro/grok — open bot-cards.md`);
  }
  if (staff) {
    lines.push("  Named staff copied to ~/.geo-pro/staff-bundles — see STAFF.md");
    if (host === "hermes") {
      lines.push(
        "  for d in ~/.geo-pro/staff-bundles/hermes/midnight-*; do hermes profile install \"$d\" --name \"$(basename \"$d\")\" --alias -y; done",
      );
    }
  }
  lines.push(`  Updates: npx geo-pro update --license <key>`);
  lines.push(`  Support: ${SUPPORT}`);
  lines.push("");
  return lines.join("\n");
}

export async function runInstall(opts, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const log = deps.log ?? ((m) => process.stdout.write(`${m}\n`));
  const license = requireLicense(opts.license);
  const host = requireHost(opts.host);
  const staff = Boolean(opts.staff);
  const profile = opts.profile || null;

  log("Verifying license…");
  const verified = await verifyLicense(license, fetchImpl);
  log("Downloading pack…");
  const pack = await downloadPack(license, fetchImpl);
  const version = pack.version || verified.pack_version || "unknown";

  const placed = withExtracted(pack.buffer, (root) => {
    const skills = placeSkills(root, host, profile);
    const staffInfo = staff ? placeStaff(root, host) : null;
    return { skills, staffInfo };
  });

  writeRecord({
    version,
    licenseDigest: licenseDigest(license),
    host,
    staff,
    profile,
  });

  log(`Installed GEO Pro Pack ${version} for host=${host}.`);
  log(nextSteps({ host, dest: placed.skills.dest, staff, profile }));
  return { version, dest: placed.skills.dest, names: placed.skills.names };
}

export async function runUpdate(opts, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const log = deps.log ?? ((m) => process.stdout.write(`${m}\n`));
  const license = requireLicense(opts.license);
  const rec = readRecord();

  log("Checking latest version…");
  const verified = await verifyLicense(license, fetchImpl);
  const latest = verified.pack_version;
  if (rec?.version && latest && rec.version === latest) {
    log(`Up to date (${rec.version}).`);
    return { updated: false, version: rec.version };
  }

  return runInstall(
    {
      license,
      host: rec?.host || opts.host || "claude",
      staff: rec?.staff ?? opts.staff,
      profile: rec?.profile || opts.profile || null,
    },
    deps,
  ).then((r) => ({ updated: true, version: r.version }));
}

export async function runStatus(opts, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const log = deps.log ?? ((m) => process.stdout.write(`${m}\n`));
  const license = requireLicense(opts.license);
  const rec = readRecord();
  const verified = await verifyLicense(license, fetchImpl);
  const latest = verified.pack_version;
  const installed = rec?.version ?? "(not installed)";
  log(`license:  valid`);
  log(`plan:     ${verified.plan}`);
  log(`issued:   ${verified.issued_at ?? "—"}`);
  log(`installed:${installed}`);
  log(`latest:   ${latest ?? "unknown"}`);
  log(`host:     ${rec?.host ?? "—"}`);
  if (rec?.licenseDigest && rec.licenseDigest !== licenseDigest(license)) {
    log("note:     this license digest does not match the local install record");
  }
  return { valid: true, installed, latest };
}

export async function main(argv, deps = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`geo-pro: ${err.message}\n`);
    return 2;
  }
  if (opts.help || !opts.command) {
    (deps.log ?? ((m) => process.stdout.write(m)))(helpText());
    return opts.command ? 0 : 2;
  }
  try {
    if (opts.command === "install") await runInstall(opts, deps);
    else if (opts.command === "update") await runUpdate(opts, deps);
    else if (opts.command === "status") await runStatus(opts, deps);
    else {
      process.stderr.write(`geo-pro: unknown command ${opts.command}\n${helpText()}`);
      return 2;
    }
    return 0;
  } catch (err) {
    process.stderr.write(`geo-pro: ${err.message}\n`);
    return 1;
  }
}
