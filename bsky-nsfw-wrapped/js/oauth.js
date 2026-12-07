/**
 * AT Protocol OAuth for a static page: PKCE + DPoP + PAR, no backend.
 *
 * Everything here was verified against the live endpoints before being written:
 *   - PAR and token accept cross-origin POSTs (ACAO: *, allow-headers Content-Type,DPoP)
 *   - both expose `DPoP-Nonce` via access-control-expose-headers, so the nonce
 *     is readable from JS (without that, DPoP cannot work in a browser)
 *   - /.well-known/oauth-protected-resource lives on the user's PDS, NOT on
 *     bsky.social — asking bsky.social returns 404
 *
 * The access token is audience-bound to the PDS and never leaves this origin.
 * There is no client secret: the client is public, identified by the URL of
 * oauth-client-metadata.json.
 */

import { APP } from "./config.js?v=ec9c1243";

// ── base64url ───────────────────────────────────────────────────────────

export function b64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const enc = new TextEncoder();
const b64uJson = (obj) => b64u(enc.encode(JSON.stringify(obj)));

export async function sha256(data) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

// ── storage ─────────────────────────────────────────────────────────────

const DB_NAME = "bsky-wrapped";
const STORE = "kv";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    tx.onsuccess = () => resolve(tx.result);
    tx.onerror = () => reject(tx.error);
  });
}

async function kvSet(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
    tx.onsuccess = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function kvDel(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite").objectStore(STORE).delete(key);
    tx.onsuccess = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ── DPoP key ────────────────────────────────────────────────────────────

/**
 * The signing key, generated once per browser and kept in IndexedDB.
 *
 * `extractable: true` is required: DPoP must put the public JWK in every proof
 * header, and a non-extractable key cannot be exported at all. The private key
 * is stored as a CryptoKey (not raw bytes), so it never becomes a plain string
 * in the page — though any script on this origin could still ask the browser to
 * sign with it, which is the real threat model regardless.
 */
export async function getDpopKey() {
  const existing = await kvGet("dpop");
  if (existing) return existing;

  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const key = {
    privateKey: pair.privateKey,
    publicJwk: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y },
  };
  await kvSet("dpop", key);
  return key;
}

/** A DPoP proof JWT for one HTTP request. */
export async function dpopProof(url, method, { nonce, accessToken } = {}) {
  const key = await getDpopKey();
  const header = { typ: "dpop+jwt", alg: "ES256", jwk: key.publicJwk };
  const payload = {
    jti: b64u(randomBytes(16)),
    htm: method.toUpperCase(),
    htu: new URL(url).origin + new URL(url).pathname,   // no query, no fragment
    iat: Math.floor(Date.now() / 1000),
  };
  if (nonce) payload.nonce = nonce;
  if (accessToken) payload.ath = b64u(await sha256(enc.encode(accessToken)));

  const signingInput = `${b64uJson(header)}.${b64uJson(payload)}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, key.privateKey, enc.encode(signingInput));
  return `${signingInput}.${b64u(sig)}`;
}

// ── discovery ───────────────────────────────────────────────────────────

export async function resolveHandle(handle) {
  const res = await fetch(
    `${APP.publicApi}/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`);
  if (!res.ok) throw new Error(`Handle não encontrado: ${handle}`);
  return (await res.json()).did;
}

export async function resolvePds(did) {
  const url = did.startsWith("did:plc:")
    ? `https://plc.directory/${did}`
    : `https://${did.replace(/^did:web:/, "")}/.well-known/did.json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Documento DID indisponível para ${did}`);
  const doc = await res.json();
  const svc = (doc.service || []).find(
    (s) => s.id === "#atproto_pds" || s.id.endsWith("#atproto_pds"));
  if (!svc) throw new Error("O documento DID não declara um PDS");
  return svc.serviceEndpoint;
}

/** The PDS advertises which authorization server(s) it trusts. */
export async function discoverAuthServer(pds) {
  const res = await fetch(`${pds}/.well-known/oauth-protected-resource`);
  if (!res.ok) throw new Error(`Sem metadados de recurso em ${pds}`);
  const meta = await res.json();
  const issuer = (meta.authorization_servers || [])[0];
  if (!issuer) throw new Error("O PDS não anuncia authorization_servers");
  return issuer;
}

export async function authServerMetadata(issuer) {
  const res = await fetch(`${issuer}/.well-known/oauth-authorization-server`);
  if (!res.ok) throw new Error(`Sem metadados OAuth em ${issuer}`);
  return res.json();
}

// ── the flow ────────────────────────────────────────────────────────────

const PKCE_KEY = "pkce";

/**
 * DPoP nonces are per-origin: the authorization server and each PDS hand out
 * their own, so they must not share one slot.
 */
const nonceKey = (origin) => `dpop-nonce:${origin}`;

export async function getNonce(url) {
  return kvGet(nonceKey(new URL(url).origin));
}

export async function setNonce(url, nonce) {
  if (nonce) await kvSet(nonceKey(new URL(url).origin), nonce);
}

/**
 * POST with a DPoP proof, retrying once with the server-provided nonce.
 *
 * The auth server answers `use_dpop_nonce` and hands back a nonce it expects to
 * see next; skipping that retry is the single most common reason a DPoP flow
 * fails silently.
 */
async function dpopFetch(url, form, { accessToken } = {}) {
  const attempt = async (nonce) => {
    const headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      DPoP: await dpopProof(url, "POST", { nonce, accessToken }),
    };
    const res = await fetch(url, { method: "POST", headers, body: form.toString() });
    const nonceHeader = res.headers.get("DPoP-Nonce");
    let body = null;
    try { body = await res.json(); } catch { /* non-JSON error body */ }
    return { res, body, nonce: nonceHeader };
  };

  let out = await attempt(await getNonce(url));
  if (out.nonce) await setNonce(url, out.nonce);
  if (!out.res.ok && out.body?.error === "use_dpop_nonce" && out.nonce) {
    out = await attempt(out.nonce);           // retry with the fresh nonce
    if (out.nonce) await setNonce(url, out.nonce);
  }
  if (!out.res.ok) {
    const msg = out.body?.error_description || out.body?.error || out.res.statusText;
    throw new Error(`${out.res.status}: ${msg}`);
  }
  return out.body;
}

/** Step 1 — send the user to their auth server. */
export async function startLogin(handleInput) {
  const handle = handleInput.trim().replace(/^@/, "").toLowerCase();
  const did = await resolveHandle(handle);
  const pds = await resolvePds(did);
  const issuer = await discoverAuthServer(pds);
  const meta = await authServerMetadata(issuer);

  const verifier = b64u(randomBytes(32));
  const challenge = b64u(await sha256(enc.encode(verifier)));
  const state = b64u(randomBytes(16));
  await kvSet(PKCE_KEY, { verifier, state, handle, pds });

  const form = new URLSearchParams({
    client_id: APP.clientId,
    response_type: "code",
    redirect_uri: APP.redirectUri,
    scope: APP.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    login_hint: handle,
  });

  const par = await dpopFetch(meta.pushed_authorization_request_endpoint, form);
  const authUrl = new URL(meta.authorization_endpoint);
  authUrl.searchParams.set("client_id", APP.clientId);
  authUrl.searchParams.set("request_uri", par.request_uri);
  location.assign(authUrl.href);
}

/** Step 2 — the callback page calls this with the query string. */
export async function completeLogin(params) {
  const error = params.get("error");
  if (error) {
    // The authorization server keeps a pushed request for ~5 minutes
    // (expires_in on the PAR response). Coming back later — or after a
    // reload/back navigation — yields "Unknown request_uri", which is an
    // ordinary timeout, not a broken client.
    const detail = params.get("error_description") || error;
    const expired = /unknown request_uri|expired/i.test(detail)
      || error === "invalid_request";
    await clearPending();
    const err = new Error(expired
      ? "A sessão de login expirou. O Bluesky mantém o pedido por cerca de 5 "
        + "minutos, então é preciso concluir o login nesse intervalo."
      : detail);
    err.recoverable = true;
    throw err;
  }

  const pending = await kvGet(PKCE_KEY);
  if (!pending) throw new Error("Nenhum login em andamento neste navegador");
  if (params.get("state") !== pending.state) throw new Error("state não confere");

  const issuer = await discoverAuthServer(pending.pds);
  const meta = await authServerMetadata(issuer);

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.get("code"),
    redirect_uri: APP.redirectUri,
    client_id: APP.clientId,
    code_verifier: pending.verifier,
  });
  const tokens = await dpopFetch(meta.token_endpoint, form);
  await kvSet("tokens", {
    ...tokens,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    issuer, tokenEndpoint: meta.token_endpoint,
    pds: pending.pds, handle: pending.handle,
  });
  await kvDel(PKCE_KEY);
  return tokens;
}

/** Drop any half-finished login state (expired or abandoned attempt). */
export async function clearPending() {
  await kvDel(PKCE_KEY);
}

export async function getSession() {
  return kvGet("tokens");
}

export async function currentAccessToken() {
  const t = await kvGet("tokens");
  if (!t) return null;
  if (Date.now() < t.expiresAt - 60_000) return t.access_token;

  const issuer = t.issuer || (await discoverAuthServer(t.pds));
  const meta = await authServerMetadata(issuer);
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: t.refresh_token,
    client_id: APP.clientId,
  });
  const refreshed = await dpopFetch(meta.token_endpoint, form);
  const next = {
    ...t, ...refreshed,
    expiresAt: Date.now() + (refreshed.expires_in ?? 3600) * 1000,
  };
  await kvSet("tokens", next);
  return next.access_token;
}

export async function logout() {
  const t = await kvGet("tokens");
  await kvDel("tokens");
  if (!t?.issuer) return;
  try {
    const meta = await authServerMetadata(t.issuer);
    const form = new URLSearchParams({
      token: t.refresh_token, client_id: APP.clientId });
    await dpopFetch(meta.revocation_endpoint, form);
  } catch { /* revoking is best-effort; the local copy is already gone */ }
}
