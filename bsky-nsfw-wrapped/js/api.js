/**
 * Data layer for the browser personal report.
 *
 * Uses the visitor's own OAuth token against their PDS. The PDS proxies the
 * AppView, so app.bsky.feed.searchPosts is reachable from here — that is what
 * makes a tag-scoped query a handful of requests instead of a ~60-page feed
 * walk.
 *
 * Everything is read-only: we never post, like, follow or delete.
 */

import { currentAccessToken, dpopProof, getNonce, getSession, setNonce }
  from "./oauth.js?v=eb85f4b4";
import { TAG_GROUPS, TAG_ORDER } from "./aggregate.js?v=f826c555";

const PAGE = 100;            // API maximum
const SLEEP_MS = 120;        // be polite; no published rate limit
const MAX_PAGES_PER_TAG = 50;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One authenticated GET against the visitor's PDS. */
async function pdsGet(path, params) {
  const token = await currentAccessToken();
  if (!token) throw new Error("not-logged-in");
  const session = await getSession();

  const url = new URL(`/xrpc/${path}`, session.pds);
  for (const [k, v] of Object.entries(params || {})) {
    if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x));
    else if (v !== undefined && v !== null) url.searchParams.set(k, v);
  }

  // The PDS requires a DPoP nonce on resource requests too, not just on the
  // authorization server's endpoints. Without the retry below every call gets
  // 401 use_dpop_nonce.
  const attempt = async (nonce) => {
    const res = await fetch(url.href, {
      headers: {
        Authorization: `DPoP ${token}`,
        // dpopProof strips the query from htu, as the spec requires.
        DPoP: await dpopProof(url.href, "GET", { accessToken: token, nonce }),
      },
    });
    const fresh = res.headers.get("DPoP-Nonce");
    if (fresh) await setNonce(url.href, fresh);
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* non-JSON error */ }
    return { res, body, text };
  };

  let out = await attempt(await getNonce(url.href));
  if (out.res.status === 401 && out.body?.error === "use_dpop_nonce") {
    const nonce = await getNonce(url.href);
    if (nonce) out = await attempt(nonce);
  }

  if (out.res.status === 401) {
    const detail = out.body?.error || out.body?.message || "";
    throw new Error(`unauthorized${detail ? `: ${detail}` : ""}`);
  }
  if (!out.res.ok) {
    throw new Error(`${path}: HTTP ${out.res.status} ${out.text.slice(0, 160)}`);
  }
  return out.body;
}

// ── post normalisation ──────────────────────────────────────────────────

const IMAGE_TYPES = new Set(["app.bsky.embed.images#view", "app.bsky.embed.gallery#view"]);
const VIDEO_TYPES = new Set(["app.bsky.embed.video#view"]);
// The namespace is "app.bsky.embed.", not "app.bsky." — otherwise an
// unqualified "video#view" becomes "app.bsky.video#view" and matches nothing.
const qualify = (t) => {
  if (!t) return "";
  return t.startsWith("app.bsky.") ? t : `app.bsky.embed.${t}`;
};

/**
 * Same classification as collect.embed_kind, so the browser and the
 * server-side collector cannot disagree about what counts as media.
 * Gallery embeds are images; a quote wrapping media reports the inner type.
 */
export function embedKind(post) {
  const e = post.embed || {};
  let t = qualify(e.$type);
  if (t === "app.bsky.embed.recordWithMedia#view") {
    t = qualify((e.media || {}).$type);
    if (IMAGE_TYPES.has(t)) return "image";
    if (VIDEO_TYPES.has(t)) return "video";
    return "record";
  }
  if (IMAGE_TYPES.has(t)) return "image";
  if (VIDEO_TYPES.has(t)) return "video";
  if (t === "app.bsky.embed.external#view") return "external";
  if (t === "app.bsky.embed.record#view") return "record";
  return "none";
}

/** Hashtags from rich-text facets, plus the legacy record.tags array. */
export function extractTags(post) {
  const rec = post.record || {};
  const out = new Set();
  for (const facet of rec.facets || []) {
    for (const feat of facet.features || []) {
      if (String(feat.$type || "").endsWith("tag")) {
        const t = String(feat.tag || "").replace(/^#/, "").toLowerCase();
        if (t) out.add(t);
      }
    }
  }
  for (const t of rec.tags || []) {
    const v = String(t).replace(/^#/, "").toLowerCase();
    if (v) out.add(v);
  }
  return [...out];
}

/** PostView → the shape aggregate.js?v=f826c555 expects. */
export function toPost(view) {
  const rec = view.record || {};
  const author = view.author || {};
  const embed = embedKind(view);
  const tags = extractTags(view);
  return {
    uri: view.uri,
    did: author.did,
    handle: author.handle,
    tags,
    tags_json: JSON.stringify(tags),
    created_at: rec.createdAt,
    like_count: view.likeCount ?? 0,
    reply_count: view.replyCount ?? 0,
    repost_count: view.repostCount ?? 0,
    embed_type: embed,
    has_picture: embed === "image" ? 1 : 0,
    text: rec.text || "",
  };
}

// ── fetching ────────────────────────────────────────────────────────────

/**
 * Every post by `handle` carrying any calendar tag, within a date range.
 *
 * One query per tag name (Monday and Friday each own two), paginated to
 * exhaustion and deduplicated by URI, since a post may carry several tags.
 *
 * Deliberately no `lang` filter: this asks for the person's own posts, and
 * declared language is frequently wrong. That filter was what made the
 * server-side report undercount one tested account by 25%.
 */
export async function fetchTaggedPosts(handle, { since, until, onProgress } = {}) {
  const seen = new Map();
  const names = [...new Set(TAG_ORDER.flatMap((t) => TAG_GROUPS[t]))];

  for (const [index, tag] of names.entries()) {
    let cursor = null;
    let pages = 0;
    do {
      const params = { q: tag, tag, author: handle, limit: PAGE,
                       since, until, sort: "latest" };
      if (cursor) params.cursor = cursor;
      const data = await pdsGet("app.bsky.feed.searchPosts", params);
      for (const view of data.posts || []) {
        if (!seen.has(view.uri)) seen.set(view.uri, toPost(view));
      }
      cursor = data.cursor;
      pages += 1;
      onProgress?.({ tag, index, total: names.length, posts: seen.size });
      if (cursor) await sleep(SLEEP_MS);
    } while (cursor && pages < MAX_PAGES_PER_TAG);
  }
  return [...seen.values()];
}

export async function fetchProfile(handle) {
  try {
    return await pdsGet("app.bsky.actor.getProfile", { actor: handle });
  } catch {
    return null;
  }
}

/** Everything the aggregation needs, from the visitor's own account. */
export async function collectForReport({ since, until, onProgress } = {}) {
  const session = await getSession();
  if (!session?.handle) throw new Error("not-logged-in");
  const [posts, profile] = await Promise.all([
    fetchTaggedPosts(session.handle, { since, until, onProgress }),
    fetchProfile(session.handle),
  ]);
  return { handle: session.handle, posts, profile };
}
