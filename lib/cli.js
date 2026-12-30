import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ISSUES_URL, downloadPack, latestRelease } from "./api.js";
import { HOSTS, placeSkills, placeStaff } from "./hosts.js";
import { readRecord, writeRecord } from "./record.js";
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
    const a = rest.shift();
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--staff") out.staff = true;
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

export async function runInstall(opts, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const log = deps.log ?? ((m) => process.stdout.write(`${m}\n`));
  const host = requireHost(opts.host);
  const staff = Boolean(opts.staff);
  const profile = opts.profile || null;

  log("Finding the newest version…");
  const { version, url } = await latestRelease(fetchImpl);
  log(`Downloading version ${version}…`);
  const zip = await downloadPack(url, fetchImpl);

  const placed = withExtracted(zip, (root) => {
    const skills = placeSkills(root, host, profile);
    const staffInfo = staff ? placeStaff(root, host) : null;
    return { skills, staffInfo };
  });

  writeRecord({ version, host, staff, profile });

  log(`Installed GEO Pro Pack ${version} for host=${host}.`);
  log(nextSteps({ host, dest: placed.skills.dest, staff, profile }));
  return { version, dest: placed.skills.dest, names: placed.skills.names };
}

export async function runUpdate(opts, deps = {}) {
  const fetchImpl = deps.fetch ?? fetch;
  const log = deps.log ?? ((m) => process.stdout.write(`${m}\n`));
  const rec = readRecord();

  log("Checking the newest version…");
  const { version: latest } = await latestRelease(fetchImpl);
  if (rec?.version === latest) {
    log(`Up to date (${latest}).`);
    return { updated: false, version: latest };
  }

  return runInstall(
    {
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
  const rec = readRecord();
  const { version: latest } = await latestRelease(fetchImpl);
  const installed = rec?.version ?? null;
  log(`installed: ${installed ?? "not installed"}`);
  log(`newest:    ${latest}`);
  log(`host:      ${rec?.host ?? "—"}`);
  return { installed, latest };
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
