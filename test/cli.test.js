import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { helpText, main, parseArgs } from "../lib/cli.js";
import { unzipBuffer } from "../lib/unzip.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "1.4.0";
const RUN = "npx github:abouchard11/geo-pro";

// Written out here on purpose: a typo in the installer's own link has to fail these tests.
const PACK = "https://github.com/abouchard11/midnight-seo-skills";
const NEWEST = `${PACK}/releases/latest/download/midnight-geo-pro.zip`;
const STORAGE = "https://release-assets.githubusercontent.com/signed/midnight-geo-pro.zip";
const releaseUrl = (version) => `${PACK}/releases/download/geo-pro-v${version}/midnight-geo-pro.zip`;
const redirect = (to, status = 302) => new Response(null, { status, headers: { Location: to } });

// The commands write to the home folder. Point them away from the real one before anything
// runs, so a skipped setup step can never install test files over someone's own skills.
const NOWHERE = mkdtempSync(join(tmpdir(), "geo-pro-nowhere-"));
process.env.GEO_PRO_HOME = NOWHERE;
process.env.HOME = NOWHERE;
process.on("exit", () => rmSync(NOWHERE, { recursive: true, force: true }));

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
  header.writeUInt32LE(crc32(data), 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  return Buffer.concat([header, nameBuf, data]);
}

/** A pack zip whose files name their version, so a test can tell which one was installed. */
function packZip(version = VERSION, { skills = true, staff = true } = {}) {
  const root = `midnight-geo-pro-v${version}`;
  return Buffer.concat([
    storeEntry(`${root}/README.md`, "# pack\n"),
    ...(skills ? [storeEntry(`${root}/skills/geo/SKILL.md`, `# geo ${version}\n`)] : []),
    ...(skills ? [storeEntry(`${root}/skills/aeo/SKILL.md`, "# aeo\n")] : []),
    ...(staff ? [storeEntry(`${root}/staff-bundles/STAFF.md`, `# staff ${version}\n`)] : []),
    ...(staff ? [storeEntry(`${root}/staff-bundles/grok/bot-cards.md`, `# cards ${version}\n`)] : []),
  ]);
}

/** GitHub as the installer sees it: newest link, then versioned link, then GitHub's file storage. */
function fakeGitHub({ version = VERSION, zip = packZip(version), newest, release, storage } = {}) {
  const calls = [];
  const routes = {
    [NEWEST]: { method: "HEAD", answer: newest ?? (() => redirect(releaseUrl(version))) },
    [releaseUrl(version)]: { method: "GET", answer: release ?? (() => redirect(STORAGE)) },
    [STORAGE]: { method: "GET", answer: storage ?? (() => new Response(zip)) },
  };
  const fetch = async (url, init = {}) => {
    calls.push(String(url));
    const route = routes[String(url)];
    assert.ok(route, `unexpected request: ${url}`);
    assert.equal(init.method ?? "GET", route.method, `method for ${url}`);
    assert.equal(init.redirect, "manual", `redirects are checked one at a time: ${url}`);
    return route.answer();
  };
  return { fetch, calls };
}

describe("the commands", () => {
  let home;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "geo-pro-home-"));
    process.env.GEO_PRO_HOME = home;
  });

  afterEach(() => {
    process.env.GEO_PRO_HOME = NOWHERE;
    rmSync(home, { recursive: true, force: true });
  });

  const read = (rel) => readFileSync(join(home, rel), "utf8");
  const record = () => JSON.parse(read(".geo-pro/installed.json"));
  const saveRecord = (body) => {
    mkdirSync(join(home, ".geo-pro"), { recursive: true });
    writeFileSync(join(home, ".geo-pro/installed.json"), typeof body === "string" ? body : JSON.stringify(body));
  };

  /** Runs the real command line and returns its exit code and everything it printed. */
  async function run(args, github = fakeGitHub()) {
    const out = [];
    const original = process.stderr.write;
    let err = "";
    process.stderr.write = (chunk) => {
      err += chunk;
      return true;
    };
    try {
      const code = await main(args, { fetch: github.fetch, log: (m) => out.push(m) });
      return { code, out: out.join("\n"), err };
    } finally {
      process.stderr.write = original;
    }
  }

  it("install: fills an empty home with no key, from GitHub only", async () => {
    const github = fakeGitHub();
    const { code, out } = await run(["install"], github);
    assert.equal(code, 0);
    assert.equal(read(".claude/skills/geo/SKILL.md"), `# geo ${VERSION}\n`);
    assert.equal(read(".claude/skills/aeo/SKILL.md"), "# aeo\n");
    assert.deepEqual(github.calls, [NEWEST, releaseUrl(VERSION), STORAGE]);
    assert.match(out, /run \/geo yourdomain\.com/);
  });

  for (const [flags, dest] of [
    [["--host", "claude"], ".claude/skills"],
    [["--host=hermes"], ".hermes/skills"],
    [["--host", "hermes", "--profile", "work-2"], ".hermes/profiles/work-2/skills"],
    [["--host", "grok"], ".geo-pro/grok/skills"],
  ]) {
    it(`install: ${flags.join(" ")} installs to ~/${dest}`, async () => {
      assert.equal((await run(["install", ...flags])).code, 0);
      assert.equal(read(`${dest}/geo/SKILL.md`), `# geo ${VERSION}\n`);
    });
  }

  it("install: --staff adds the staff bundles, and the cards for Grok", async () => {
    assert.equal((await run(["install", "--host", "grok", "--staff"])).code, 0);
    assert.equal(read(".geo-pro/staff-bundles/STAFF.md"), `# staff ${VERSION}\n`);
    assert.equal(read(".geo-pro/grok/bot-cards.md"), `# cards ${VERSION}\n`);
  });

  it("install: records the version and choices, and nothing about a license", async () => {
    await run(["install", "--host", "hermes", "--profile", "work", "--staff"]);
    const { installedAt, ...rest } = record();
    assert.deepEqual(rest, { version: VERSION, host: "hermes", staff: true, profile: "work" });
    assert.ok(Date.parse(installedAt));
  });

  const work = { host: "hermes", staff: true, profile: "work", installedAt: "2026-10-01T00:00:00.000Z" };

  it("update: downloads nothing when the newest version is installed", async () => {
    saveRecord({ ...work, version: VERSION });
    const github = fakeGitHub();
    const { code, out } = await run(["update"], github);
    assert.equal(code, 0);
    assert.match(out, new RegExp(`Up to date \\(${VERSION}\\)`));
    assert.deepEqual(github.calls, [NEWEST]);
  });

  for (const [what, extra] of [
    ["a record from this version", {}],
    ["a record from the license-key version", { licenseDigest: "a".repeat(64) }],
  ]) {
    it(`update: installs a newer pack where ${what} says, and asks for the version once`, async () => {
      saveRecord({ ...work, version: VERSION, ...extra });
      const github = fakeGitHub({ version: "1.10.0" });
      const { code } = await run(["update"], github);
      assert.equal(code, 0);
      assert.equal(read(".hermes/profiles/work/skills/geo/SKILL.md"), "# geo 1.10.0\n");
      assert.equal(read(".geo-pro/staff-bundles/STAFF.md"), "# staff 1.10.0\n");
      assert.equal(existsSync(join(home, ".claude")), false, "only the recorded host is touched");
      assert.deepEqual(github.calls, [NEWEST, releaseUrl("1.10.0"), STORAGE]);
      const { installedAt, ...rest } = record();
      assert.deepEqual(rest, { version: "1.10.0", host: "hermes", staff: true, profile: "work" });
      assert.notEqual(installedAt, work.installedAt);
    });
  }

  it("update: removes an old key digest even when there is nothing to install", async () => {
    saveRecord({ ...work, version: VERSION, licenseDigest: "a".repeat(64) });
    const github = fakeGitHub();
    assert.equal((await run(["update"], github)).code, 0);
    assert.deepEqual(record(), { version: VERSION, ...work });
    assert.deepEqual(github.calls, [NEWEST]);
  });

  it("update: never goes back to an older version", async () => {
    saveRecord({ ...work, version: "1.10.0" });
    const github = fakeGitHub({ version: "1.9.0" });
    const { code, out } = await run(["update"], github);
    assert.equal(code, 0);
    assert.match(out, /Up to date \(1\.10\.0\)/);
    assert.deepEqual(github.calls, [NEWEST]);
  });

  it("update: works like install when nothing is installed yet", async () => {
    assert.equal((await run(["update", "--host", "grok"])).code, 0);
    assert.equal(read(".geo-pro/grok/skills/geo/SKILL.md"), `# geo ${VERSION}\n`);
  });

  for (const [when, saved, lines] of [
    ["nothing is installed", null, ["installed: not installed", "newest:    1.4.0", "host:      —"]],
    ["the newest is installed", "1.4.0", ["installed: 1.4.0", "newest:    1.4.0", "host:      grok"]],
    ["an older one is installed", "1.3.0", ["installed: 1.3.0", "newest:    1.4.0", "host:      grok"]],
  ]) {
    it(`status: prints three lines and downloads nothing when ${when}`, async () => {
      if (saved) saveRecord({ version: saved, host: "grok", staff: false, profile: null });
      const github = fakeGitHub();
      const { code, out } = await run(["status"], github);
      assert.equal(code, 0);
      assert.deepEqual(out.split("\n"), lines);
      assert.deepEqual(github.calls, [NEWEST]);
    });
  }

  const evil = "/abouchard11/midnight-seo-skills/releases/download/geo-pro-v9.9.9/midnight-geo-pro.zip";
  for (const [when, github, message, args = ["install"]] of [
    ["there is no release", { newest: () => new Response(null, { status: 404 }) }, /answered 404/],
    ["an error answer still names a release", { newest: () => redirect(releaseUrl(VERSION), 500) }, /answered 500/],
    ["the newest link names no version", { newest: () => redirect("https://github.com/login") }, /version/],
    ["the newest link points at another site", { newest: () => redirect(`https://github.com.example.com${evil}`) }, /version/],
    ["the newest link points at another repository", { newest: () => redirect(`https://github.com${evil}`.replace("abouchard11", "someone")) }, /version/],
    ["the download is sent to another site", { release: () => redirect("https://example.com/midnight-geo-pro.zip") }, /away from GitHub/],
    ["the download is sent to a lookalike site", { release: () => redirect("https://evilgithubusercontent.com/x.zip") }, /away from GitHub/],
    ["the download drops https", { release: () => redirect(STORAGE.replace("https", "http")) }, /away from GitHub/],
    ["the download redirects forever", { storage: () => redirect(STORAGE) }, /too many times/],
    ["the download fails", { storage: () => new Response("gone", { status: 503 }) }, /answered 503/],
    ["the file is not a zip", { storage: () => new Response("<html>") }, /did not return a zip/],
    ["the zip has no skills", { zip: packZip(VERSION, { skills: false }) }, /no skills\//],
    ["--staff is asked for and the zip has none", { zip: packZip(VERSION, { staff: false }) }, /no staff-bundles\//, ["install", "--staff"]],
    ["the host is unknown", {}, /unknown --host/, ["install", "--host", "cursor"]],
    ...["../../x", "a/b", "..", ".", "a\\b", "/tmp/x"].map((name) => [
      `the profile is ${name}`,
      {},
      /--profile/,
      ["install", "--host", "hermes", "--profile", name],
    ]),
  ]) {
    it(`exits with 1 and leaves the home empty when: ${when}`, async () => {
      const { code, err } = await run(args, fakeGitHub(github));
      assert.equal(code, 1);
      assert.match(err, message);
      assert.deepEqual(readdirSync(home), []);
    });
  }

  it("exits with 1 and leaves the home empty when: another site or repository is never asked for a file", async () => {
    const github = fakeGitHub({ newest: () => redirect(`https://github.com.example.com${evil}`) });
    await run(["install"], github);
    assert.deepEqual(github.calls, [NEWEST]);
    const sentAway = fakeGitHub({ release: () => redirect("https://example.com/midnight-geo-pro.zip") });
    await run(["install"], sentAway);
    assert.deepEqual(sentAway.calls, [NEWEST, releaseUrl(VERSION)]);
  });

  for (const [what, body] of [
    ["cut short", '{"version": "1.3.0", "ho'],
    ["empty", ""],
    ["not a record", "null"],
    ["an unknown host", { version: "1.3.0", host: "cursor" }],
    ["a profile that is a path", { version: "1.3.0", host: "hermes", profile: "../../x" }],
  ]) {
    it(`stops at a damaged record: ${what}`, async () => {
      saveRecord(body);
      const before = read(".geo-pro/installed.json");
      for (const command of ["update", "status"]) {
        const { code, err } = await run([command]);
        assert.equal(code, 1, command);
        assert.match(err, /installed\.json is damaged\. Delete it and run install again/, command);
      }
      assert.equal(read(".geo-pro/installed.json"), before);
      assert.deepEqual(readdirSync(home), [".geo-pro"]);
    });
  }

  it("command line: reads install --host --staff --profile, with nothing else required", () => {
    assert.deepEqual(parseArgs(["install", "--host", "hermes", "--staff", "--profile=work"]), {
      command: "install",
      host: "hermes",
      staff: true,
      profile: "work",
      help: false,
    });
  });

  for (const [args, message] of [
    [["install", "--nope"], /unknown flag: --nope/],
    [["install", "--host"], /--host needs a value/],
    [["install", "--host="], /--host needs a value/],
    [["install", "--host", "hermes", "--profile", "--staff"], /--profile needs a value/],
    [["frobnicate"], /unknown command/],
  ]) {
    it(`command line: ${args.join(" ")} exits with 2 and changes nothing`, async () => {
      const { code, err } = await run(args);
      assert.equal(code, 2);
      assert.match(err, message);
      assert.deepEqual(readdirSync(home), []);
    });
  }

  it("command line: never repeats or stores a key from an old command", async () => {
    const key = "MDGP-AAAA-BBBB-CCCC-DDDD";
    for (const args of [
      ["install", "--license", key],
      ["install", `--license=${key}`],
      ["install", "--profile", `--license=${key}`],
      ["install", key],
    ]) {
      const { code, out, err } = await run(args);
      assert.equal(code, 2, args.join(" "));
      assert.equal((out + err).includes(key), false, args.join(" "));
      assert.deepEqual(readdirSync(home), []);
    }
  });

  it("command line: asking for help succeeds, and a missing command does not", async () => {
    assert.deepEqual(await run(["--help"]), { code: 0, out: helpText(), err: "" });
    assert.deepEqual(await run([]), { code: 2, out: helpText(), err: "" });
  });

  it("no text a user sees asks for a key or payment, or shows a command that does not work", async () => {
    const texts = {
      help: helpText(),
      readme: readFileSync(join(ROOT, "README.md"), "utf8"),
      "package.json": readFileSync(join(ROOT, "package.json"), "utf8"),
    };
    for (const host of ["claude", "hermes", "grok"]) {
      texts[`after install on ${host}`] = (await run(["install", "--host", host, "--staff"])).out;
    }
    for (const [name, text] of Object.entries(texts)) {
      assert.doesNotMatch(text, /MDGP|--license|license key|proprietary|single-seat|\$99|\bbuy/i, name);
      for (const [command] of text.matchAll(/npx \S+/g)) assert.equal(command, RUN, name);
    }
    for (const command of ["install", "update", "status"]) {
      assert.ok(texts.help.includes(`${RUN} ${command}`), command);
    }
    assert.ok(texts.readme.includes(`${RUN} install`));
    for (const host of ["claude", "hermes", "grok"]) {
      assert.ok(texts[`after install on ${host}`].includes(`Updates: ${RUN} update`), host);
      assert.ok(texts[`after install on ${host}`].includes(`${PACK}/issues`), host);
    }
  });
});

describe("unzipBuffer", () => {
  it("writes stored files and rejects traversal", () => {
    const dir = mkdtempSync(join(tmpdir(), "geo-pro-uz-"));
    try {
      unzipBuffer(packZip(), dir);
      assert.equal(
        readFileSync(join(dir, `midnight-geo-pro-v${VERSION}/skills/geo/SKILL.md`), "utf8"),
        `# geo ${VERSION}\n`,
      );
      assert.throws(() => unzipBuffer(storeEntry("../evil.txt", "nope"), dir), /traversal|absolute/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
