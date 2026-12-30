const PACK_REPO = "https://github.com/abouchard11/midnight-seo-skills";

export const ISSUES_URL = `${PACK_REPO}/issues`;

/** GitHub redirects this link to the newest release's copy of the file. */
const LATEST_URL = `${PACK_REPO}/releases/latest/download/midnight-geo-pro.zip`;

const RELEASE_RE =
  /^https:\/\/github\.com\/abouchard11\/midnight-seo-skills\/releases\/download\/geo-pro-v(\d+\.\d+\.\d+)\/midnight-geo-pro\.zip$/;

const MAX_HOPS = 5;

const isRedirect = (status) => [301, 302, 303, 307, 308].includes(status);

/** GitHub keeps release files on its own storage hosts, one redirect away from github.com. */
function isGitHub(url) {
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && (hostname === "github.com" || hostname.endsWith(".githubusercontent.com"));
}

/**
 * Newest pack version and its download link, read from the redirect alone.
 * Nothing is downloaded here, so `status` and `update` stay cheap.
 */
export async function latestRelease(fetchImpl) {
  const res = await fetchImpl(LATEST_URL, { method: "HEAD", redirect: "manual" });
  if (!isRedirect(res.status)) {
    throw new Error(`GitHub answered ${res.status} when asked for the newest pack release`);
  }
  const url = res.headers.get("location") ?? "";
  const version = RELEASE_RE.exec(url)?.[1];
  if (!version) {
    throw new Error("could not read the newest pack version from GitHub's answer");
  }
  return { version, url };
}

/** Follows redirects one at a time, so no request ever leaves GitHub. */
export async function downloadPack(url, fetchImpl) {
  let next = url;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    if (!isGitHub(next)) {
      throw new Error("the pack download was redirected away from GitHub");
    }
    const res = await fetchImpl(next, { redirect: "manual" });
    if (isRedirect(res.status)) {
      next = new URL(res.headers.get("location") ?? "", next).href;
      continue;
    }
    if (!res.ok) {
      throw new Error(`pack download failed (GitHub answered ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      throw new Error("GitHub did not return a zip");
    }
    return buf;
  }
  throw new Error("the pack download was redirected too many times");
}
