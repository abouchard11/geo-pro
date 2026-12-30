import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { LATEST_URL } from "../lib/api.js";
import { helpText, main, parseArgs, runInstall, runStatus, runUpdate } from "../lib/cli.js";
import { readRecord } from "../lib/record.js";
import { unzipBuffer } from "../lib/unzip.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "1.4.0";
const versionedUrl = (version) =>
  `https://github.com/abouchard11/midnight-seo-skills/releases/download/geo-pro-v${version}/midnight-geo-pro.zip`;

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function storeEntry(name, content) {
  const nameBuf = Buffer.from(name);
  const data = Buffer.from(content);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(0, 8);
  header.writeUInt32LE(crc32(data), 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, nameBuf, data]);
}

function fixtureZip(version = VERSION) {
  return Buffer.concat([
    storeEntry(`midnight-geo-pro-v${version}/skills/geo/SKILL.md`, `# geo ${version}\n`),
    storeEntry(`midnight-geo-pro-v${version}/skills/aeo/SKILL.md`, "# aeo\n"),
    storeEntry(`midnight-geo-pro-v${version}/staff-bundles/STAFF.md`, "# staff\n"),
  ]);
}

/** GitHub as the installer sees it: a stable link that redirects to the newest release's file. */
function fakeGitHub({ version = VERSION, zip = fixtureZip(version), latest, download } = {}) {
  const calls = { latest: 0, download: 0, urls: [] };
  const fetch = async (url, init = {}) => {
    const u = String(url);
    calls.urls.push(u);
    if (u === LATEST_URL) {
      calls.latest += 1;
      assert.equal(init.redirect, "manual", "the version is read from the redirect, so do not follow it");
      if (latest) return latest();
      return new Response(null, { status: 302, headers: { Location: versionedUrl(version) } });
    }
    if (u === versionedUrl(version)) {
      calls.download += 1;
      if (download) return download();
      return new Response(zip, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  return { fetch, calls };
}

function captureStderr(fn) {
  const original = process.stderr.write;
  let text = "";
  process.stderr.write = (chunk) => {
    text += chunk;
    return true;
  };
  return Promise.resolve()
    .then(fn)
    .then((code) => ({ code, text }))
    .finally(() => {
      process.stderr.write = original;
    });
}

describe("parseArgs", () => {
  it("reads install --host --staff --profile, with nothing else required", () => {
    const o = parseArgs(["install", "--host", "hermes", "--staff", "--profile=work"]);
    assert.deepEqual(o, { command: "install", host: "hermes", staff: true, profile: "work", help: false });
  });

  it("rejects flags it does not know", () => {
    assert.throws(() => parseArgs(["install", "--nope"]), /unknown flag: --nope/);
  });
});

describe("unzipBuffer", () => {
  it("writes stored files and rejects traversal", () => {
    const dir = mkdtempSync(join(tmpdir(), "geo-pro-uz-"));
    try {
      unzipBuffer(fixtureZip(), dir);
      assert.equal(
        readFileSync(join(dir, `midnight-geo-pro-v${VERSION}/skills/geo/SKILL.md`), "utf8"),
        `# geo ${VERSION}\n`,
      );
      assert.throws(() => {
        unzipBuffer(storeEntry("../evil.txt", "nope"), dir);
      }, /traversal|absolute/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("install / update / status", () => {
  let home;
  let prevHome;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "geo-pro-home-"));
    prevHome = process.env.GEO_PRO_HOME;
    process.env.GEO_PRO_HOME = home;
  });

  afterEach(() => {
    if (prevHome === undefined) delete process.env.GEO_PRO_HOME;
    else process.env.GEO_PRO_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  });

  const read = (rel) => readFileSync(join(home, rel), "utf8");
  const quiet = () => {};

  it("installs into an empty home with no key, from the public release only", async () => {
    const { fetch, calls } = fakeGitHub();
    const logs = [];
    const code = await main(["install"], { fetch, log: (m) => logs.push(m) });

    assert.equal(code, 0);
    assert.equal(read(".claude/skills/geo/SKILL.md"), `# geo ${VERSION}\n`);
    assert.equal(read(".claude/skills/aeo/SKILL.md"), "# aeo\n");
    assert.deepEqual(calls.urls, [LATEST_URL, versionedUrl(VERSION)]);
    assert.match(logs.join("\n"), /github\.com\/abouchard11\/midnight-seo-skills\/issues/);
  });

  it("records what was installed and nothing about a license", async () => {
    await runInstall({ host: "claude" }, { fetch: fakeGitHub().fetch, log: quiet });
    const rec = JSON.parse(read(".geo-pro/installed.json"));
    assert.deepEqual(Object.keys(rec).sort(), ["host", "installedAt", "profile", "staff", "version"]);
    assert.equal(rec.version, VERSION);
    assert.equal(rec.host, "claude");
    assert.equal(rec.staff, false);
  });

  it("update does nothing when the installed version is the newest", async () => {
    const { fetch, calls } = fakeGitHub();
    await runInstall({ host: "claude" }, { fetch, log: quiet });
    const out = await runUpdate({}, { fetch, log: quiet });
    assert.deepEqual(out, { updated: false, version: VERSION });
    assert.equal(calls.download, 1);
  });

  it("update installs a newer version with the choices made the first time", async () => {
    await runInstall({ host: "hermes", staff: true, profile: "work" }, { fetch: fakeGitHub().fetch, log: quiet });
    const newer = fakeGitHub({ version: "1.5.0" });
    const out = await runUpdate({ host: "claude" }, { fetch: newer.fetch, log: quiet });
    assert.deepEqual(out, { updated: true, version: "1.5.0" });
    assert.equal(read(".hermes/profiles/work/skills/geo/SKILL.md"), "# geo 1.5.0\n");
    const rec = readRecord();
    assert.equal(rec.version, "1.5.0");
    assert.equal(rec.host, "hermes");
    assert.equal(rec.staff, true);
    assert.equal(rec.profile, "work");
  });

  it("update accepts a record written by the license-key version and drops its digest", async () => {
    mkdirSync(join(home, ".geo-pro"), { recursive: true });
    writeFileSync(
      join(home, ".geo-pro/installed.json"),
      JSON.stringify({ version: "1.3.0", licenseDigest: "a".repeat(64), host: "claude", staff: false, profile: null }),
    );
    const out = await runUpdate({}, { fetch: fakeGitHub().fetch, log: quiet });
    assert.deepEqual(out, { updated: true, version: VERSION });
    assert.equal("licenseDigest" in readRecord(), false);
  });

  it("status reports installed and newest without a key", async () => {
    const { fetch, calls } = fakeGitHub();
    const logs = [];
    const before = await runStatus({}, { fetch, log: (m) => logs.push(m) });
    assert.deepEqual(before, { installed: null, latest: VERSION });
    await runInstall({ host: "claude" }, { fetch, log: quiet });
    const after = await runStatus({}, { fetch, log: (m) => logs.push(m) });
    assert.deepEqual(after, { installed: VERSION, latest: VERSION });
    assert.equal(calls.download, 1, "status never downloads the pack");
    assert.match(logs.join("\n"), /not installed/);
  });

  it("--staff copies staff-bundles", async () => {
    await runInstall({ host: "claude", staff: true }, { fetch: fakeGitHub().fetch, log: quiet });
    assert.equal(read(".geo-pro/staff-bundles/STAFF.md"), "# staff\n");
  });

  const failures = [
    ["there is no release", { latest: () => new Response("Not Found", { status: 404 }) }, /404/],
    [
      "the redirect names no version",
      { latest: () => new Response(null, { status: 302, headers: { Location: "https://github.com/login" } }) },
      /version/,
    ],
    [
      "the redirect leaves the pack's own releases",
      {
        latest: () =>
          new Response(null, {
            status: 302,
            headers: { Location: "https://example.com/geo-pro-v9.9.9/midnight-geo-pro.zip" },
          }),
      },
      /version/,
    ],
    ["the download fails", { download: () => new Response("gone", { status: 500 }) }, /500/],
    ["the file is not a zip", { download: () => new Response("<html>", { status: 200 }) }, /zip/],
  ];
  for (const [when, github, message] of failures) {
    it(`fails with exit code 1 and writes nothing when ${when}`, async () => {
      const { fetch } = fakeGitHub(github);
      const { code, text } = await captureStderr(() => main(["install"], { fetch, log: quiet }));
      assert.equal(code, 1);
      assert.match(text, message);
      assert.deepEqual(readdirSync(home), []);
    });
  }
});

describe("what a reader sees", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const pkg = readFileSync(join(ROOT, "package.json"), "utf8");

  it("never asks for a key or a payment", () => {
    for (const [name, text] of Object.entries({ help: helpText(), readme, pkg })) {
      assert.doesNotMatch(text, /MDGP|--license|license key|proprietary|single-seat|\$99|\bbuy/i, name);
    }
  });

  it("only shows commands that work before the package is on npm", () => {
    for (const [name, text] of Object.entries({ help: helpText(), readme })) {
      assert.match(text, /npx github:abouchard11\/geo-pro install/, name);
      assert.doesNotMatch(text, /npx geo-pro/, name);
    }
  });
});
