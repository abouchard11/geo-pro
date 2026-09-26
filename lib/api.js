const DEFAULT_API = "https://midnightdev.dev";

export function apiBase() {
  return (process.env.GEO_PRO_API_BASE || DEFAULT_API).replace(/\/$/, "");
}

export function verifyUrl(key) {
  const url = new URL("/api/geo-pack/license-verify", apiBase());
  url.searchParams.set("key", key);
  return url.toString();
}

export function packUrl(key) {
  const url = new URL("/api/geo-pack/pack", apiBase());
  url.searchParams.set("license", key);
  url.searchParams.set("v", "latest");
  return url.toString();
}

async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { valid: false, error: text || `HTTP ${res.status}` };
  }
}

export async function verifyLicense(key, fetchImpl = fetch) {
  const res = await fetchImpl(verifyUrl(key), {
    headers: { Accept: "application/json" },
    redirect: "follow",
  });
  const body = await readJson(res);
  if (!res.ok || body.valid !== true) {
    const err = new Error(body.error || `License verification failed (${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return {
    valid: true,
    version: body.version ?? "latest",
    issued_at: body.issued_at ?? null,
    plan: body.plan ?? "geo-pro",
    pack_version: body.pack_version ?? res.headers.get("x-geo-pack-version"),
  };
}

export async function downloadPack(key, fetchImpl = fetch) {
  const res = await fetchImpl(packUrl(key), {
    headers: { Accept: "application/zip" },
    redirect: "follow",
  });
  if (!res.ok) {
    const body = await readJson(res);
    const err = new Error(body.error || `Pack download failed (${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new Error("server did not return a zip");
  }
  const version =
    res.headers.get("x-geo-pack-version") ||
    (res.headers.get("content-disposition") || "").match(
      /midnight-geo-pro-pack-([0-9.]+)\.zip/i,
    )?.[1] ||
    "unknown";
  return { buffer: buf, version };
}
