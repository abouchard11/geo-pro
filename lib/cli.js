import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ISSUES_URL, downloadPack, latestRelease } from "./api.js";
import { HOSTS, packDir, placeSkills, placeStaff } from "./hosts.js";
import { damagedRecord, readRecord, writeRecord } from "./record.js";
import { unzipBuffer } from "./unzip.js";

// The package is not on npm, so every command shown to a user names the GitHub source.
const RUN = "npx github:abouchard11/geo-pro";

export function parseArgs(argv) {
  const out = {
    command: null,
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
    const arg = rest.shift();
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = () => {
      const v = eq === -1 ? rest.shift() : arg.slice(eq + 1);
      if (!v || v.startsWith("-")) throw new Error(`${flag} needs a value`);
      return v;
    };
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--staff") out.staff = true;
    else if (flag === "--host") out.host = value();
    else if (flag === "--profile") out.profile = value();
    // Never repeat the value: an old command may carry a license key in it.
    else if (flag.startsWith("-")) throw new Error(`unknown flag: ${flag}`);
    else throw new Error("unexpected extra word in the command");
  }
  return out;
}

export function helpText() {
  return `geo-pro — install the free Midnight GEO Pro Pack

Usage:
  ${RUN} install [--host claude|hermes|grok] [--staff] [--profile <hermes-profile>]
  ${RUN} update
  ${RUN} status

The pack comes from its public GitHub releases. A skill you already have under
the same name is overwritten.

Problems: ${ISSUES_URL}
`;
}

function requireHost(host) {
  const h = String(host || "claude").toLowerCase();
  if (!HOSTS.includes(h)) {
    throw new Error(`unknown --host ${host} (use ${HOSTS.join("|")})`);
  }
  return h;
}

/** One folder under ~/.hermes/profiles, by the rule Hermes itself uses for profile names. */
function requireProfile(profile) {
  if (!profile) return null;
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(profile)) {
    throw new Error("--profile must be a Hermes profile name (lowercase letters, digits, - and _)");
  }
  return profile;
}

/** Where to install and what, checked the same way whether typed or read from the record. */
function choices({ host, staff, profile }) {
  return { host: requireHost(host), staff: staff === true, profile: requireProfile(profile) };
}

function savedChoices(rec) {
  try {
    return choices(rec);
  } catch {
    throw damagedRecord();
  }
}

/** A saved version that is not x.y.z counts as older than any release. */
function isNewer(version, than) {
  const parts = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split(".").map(Number) : [-1, 0, 0]);
  const [a, b] = [parts(version), parts(than)];
  const i = a.findIndex((n, k) => n !== b[k]);
  return i !== -1 && a[i] > b[i];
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
  lines.push(`  Updates: ${RUN} update`);
  lines.push(`  Problems: ${ISSUES_URL}`);
  lines.push("");
  return lines.join("\n");
}

async function installRelease({ version, url }, target, { fetch, log }) {
  const { host, staff, profile } = target;
  log(`Downloading version ${version}…`);
  const zip = await downloadPack(url, fetch);

  const dest = withExtracted(zip, (root) => {
    // Find both before copying either, so a bad zip cannot leave half an install behind.
    const skills = packDir(root, "skills");
    const bundles = staff ? packDir(root, "staff-bundles") : null;
    if (bundles) placeStaff(bundles, host);
    return placeSkills(skills, host, profile);
  });

  writeRecord({ version, ...target });

  log(`Installed GEO Pro Pack ${version} for host=${host}.`);
  log(nextSteps({ dest, ...target }));
}

async function runInstall(opts, io) {
  const target = choices(opts);
  io.log("Finding the newest version…");
  await installRelease(await latestRelease(io.fetch), target, io);
}

async function runUpdate(opts, io) {
  const rec = readRecord();
  const target = rec ? savedChoices(rec) : choices(opts);
  io.log("Checking the newest version…");
  const release = await latestRelease(io.fetch);
  if (rec && !isNewer(release.version, rec.version)) {
    // Records from the license-key version carry a digest of the key. Drop it.
    if ("licenseDigest" in rec) writeRecord(rec);
    io.log(`Up to date (${rec.version}).`);
    return;
  }
  await installRelease(release, target, io);
}

async function runStatus(io) {
  const rec = readRecord();
  const host = rec ? savedChoices(rec).host : "—";
  const { version } = await latestRelease(io.fetch);
  io.log(`installed: ${rec?.version ?? "not installed"}`);
  io.log(`newest:    ${version}`);
  io.log(`host:      ${host}`);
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
    return opts.help ? 0 : 2;
  }
  const io = {
    fetch: deps.fetch ?? fetch,
    log: deps.log ?? ((m) => process.stdout.write(`${m}\n`)),
  };
  try {
    if (opts.command === "install") await runInstall(opts, io);
    else if (opts.command === "update") await runUpdate(opts, io);
    else if (opts.command === "status") await runStatus(io);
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
