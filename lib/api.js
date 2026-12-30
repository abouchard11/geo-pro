const PACK_REPO = "https://github.com/abouchard11/midnight-seo-skills";

export const ISSUES_URL = `${PACK_REPO}/issues`;

/** GitHub redirects this link to the newest release's copy of the file. */
export const LATEST_URL = `${PACK_REPO}/releases/latest/download/midnight-geo-pro.zip`;

const RELEASE_RE =
  /^https:\/\/github\.com\/abouchard11\/midnight-seo-skills\/releases\/download\/geo-pro-v(\d+\.\d+\.\d+)\/midnight-geo-pro\.zip$/;

/**
 * Newest pack version and its download link, read from the redirect alone.
 * Nothing is downloaded here, so `status` and `update` stay cheap.
 */
export async function latestRelease(fetchImpl = fetch) {
  const res = await fetchImpl(LATEST_URL, { method: "HEAD", redirect: "manual" });
  const url = res.headers.get("location") ?? "";
  const version = RELEASE_RE.exec(url)?.[1];
  if (version) return { version, url };
  if (res.status >= 400) {
    throw new Error(`GitHub answered ${res.status} when asked for the newest pack release`);
  }
  throw new Error("could not read the newest pack version from GitHub's answer");
}

export async function downloadPack(url, fetchImpl = fetch) {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`pack download failed (GitHub answered ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new Error("GitHub did not return a zip");
  }
  return buf;
}
