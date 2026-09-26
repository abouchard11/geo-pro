import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { runInstall, runUpdate, parseArgs } from "../lib/cli.js";
import { licenseDigest, readRecord } from "../lib/record.js";
import { unzipBuffer } from "../lib/unzip.js";

const KEY = "MDGP-AAAA-AAAA-AAAA-AAAA";
const VERSION = "1.3.0";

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

function fixtureZip() {
  return Buffer.concat([
    storeEntry("midnight-geo-pro-v1.3.0/skills/geo/SKILL.md", "# geo\n"),
    storeEntry("midnight-geo-pro-v1.3.0/skills/aeo/SKILL.md", "# aeo\n"),
    storeEntry("midnight-geo-pro-v1.3.0/staff-bundles/STAFF.md", "# staff\n"),
  ]);
}

function jsonRes(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function zipRes(buf, version = VERSION) {
  return new Response(buf, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "X-Geo-Pack-Version": version,
    },
  });
}

describe("parseArgs", () => {
  it("reads install --license --host --staff", () => {
    const o = parseArgs([
      "install",
      "--license",
      KEY,
      "--host",
      "hermes",
      "--staff",
    ]);
    assert.equal(o.command, "install");
    assert.equal(o.license, KEY);
    assert.equal(o.host, "hermes");
    assert.equal(o.staff, true);
  });
});

describe("unzipBuffer", () => {
  it("writes stored files and rejects traversal", () => {
    const dir = mkdtempSync(join(tmpdir(), "geo-pro-uz-"));
    try {
      unzipBuffer(fixtureZip(), dir);
      assert.equal(
        readFileSync(join(dir, "midnight-geo-pro-v1.3.0/skills/geo/SKILL.md"), "utf8"),
        "# geo\n",
      );
      assert.throws(() => {
        unzipBuffer(storeEntry("../evil.txt", "nope"), dir);
      }, /traversal|absolute/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("install / update / record", () => {
  let home;
  let prevHome;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "geo-pro-home-"));
    prevHome = process.env.GEO_PRO_HOME;
    process.env.GEO_PRO_HOME = home;
    process.env.GEO_PRO_API_BASE = "https://midnightdev.dev";
  });

  afterEach(() => {
    if (prevHome === undefined) delete process.env.GEO_PRO_HOME;
    else process.env.GEO_PRO_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  });

  function mockFetch({ packCalls }) {
    const zip = fixtureZip();
    return async (url) => {
      const u = String(url);
      if (u.includes("/api/geo-pack/license-verify")) {
        assert.match(u, /key=MDGP-AAAA-AAAA-AAAA-AAAA/);
        assert.match(u, /^https:\/\/midnightdev\.dev\//);
        return jsonRes(200, {
          valid: true,
          version: "latest",
          issued_at: "2026-09-01T00:00:00.000Z",
          plan: "geo-pro",
          pack_version: VERSION,
        });
      }
      if (u.includes("/api/geo-pack/pack")) {
        packCalls.n += 1;
        assert.match(u, /license=MDGP-AAAA-AAAA-AAAA-AAAA/);
        return zipRes(zip);
      }
      throw new Error(`unexpected fetch ${u}`);
    };
  }

  it("install places skills and stores digest only", async () => {
    const packCalls = { n: 0 };
    const logs = [];
    const result = await runInstall(
      { license: KEY, host: "claude", staff: false },
      { fetch: mockFetch({ packCalls }), log: (m) => logs.push(m) },
    );
    assert.equal(result.version, VERSION);
    assert.equal(
      readFileSync(join(home, ".claude/skills/geo/SKILL.md"), "utf8"),
      "# geo\n",
    );
    assert.equal(
      readFileSync(join(home, ".claude/skills/aeo/SKILL.md"), "utf8"),
      "# aeo\n",
    );
    const rec = JSON.parse(readFileSync(join(home, ".geo-pro/installed.json"), "utf8"));
    assert.equal(rec.version, VERSION);
    assert.equal(rec.licenseDigest, licenseDigest(KEY));
    assert.equal(rec.licenseDigest, createHash("sha256").update(KEY, "utf8").digest("hex"));
    assert.equal("license" in rec, false);
    assert.equal(JSON.stringify(rec).includes("MDGP-"), false);
    assert.equal(JSON.stringify(rec).includes(KEY), false);
    assert.equal(packCalls.n, 1);
    assert.match(logs.join("\n"), /support@midnightdev\.dev/);
  });

  it("update no-ops when installed version is current", async () => {
    const packCalls = { n: 0 };
    const fetch = mockFetch({ packCalls });
    await runInstall(
      { license: KEY, host: "claude" },
      { fetch, log: () => {} },
    );
    assert.equal(packCalls.n, 1);
    const out = await runUpdate(
      { license: KEY },
      { fetch, log: () => {} },
    );
    assert.equal(out.updated, false);
    assert.equal(out.version, VERSION);
    assert.equal(packCalls.n, 1);
    assert.equal(readRecord().licenseDigest, licenseDigest(KEY));
  });

  it("--staff copies staff-bundles", async () => {
    await runInstall(
      { license: KEY, host: "claude", staff: true },
      { fetch: mockFetch({ packCalls: { n: 0 } }), log: () => {} },
    );
    assert.equal(
      readFileSync(join(home, ".geo-pro/staff-bundles/STAFF.md"), "utf8"),
      "# staff\n",
    );
  });
});
