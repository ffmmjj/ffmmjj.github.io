/**
 * Deployment configuration.
 *
 * `CLIENT_ID` must be the exact public URL of oauth-client-metadata.json, and
 * that file's own `client_id` field must match it character for character —
 * the authorization server fetches the URL and compares.
 *
 * On a published deployment it is derived from the page location, so no edit is
 * needed as long as the metadata file sits next to this script.
 *
 * Local development uses the atproto OAuth "Localhost Client Development"
 * exception instead, where the client_id is exactly `http://localhost` (no
 * port, empty path) and the redirect is declared as a query parameter, so
 * nothing has to be published. See DEV below for the scope limitation.
 */

/** Where the browser is, with a Node fallback so this module stays testable. */
const loc = typeof location !== "undefined"
  ? location
  : { hostname: "", protocol: "", href: "http://localhost/" };

/**
 * Directory of THIS module (…/js/), not of the page.
 *
 * Deriving it from the page URL put sibling assets at the site root, which is
 * where baseline.json?v=ea5b60e2 is not: it lives beside config.js?v=ec9c1243. import.meta.url is
 * available in browsers and in Node, so tests exercise the same value.
 */
const here = new URL(".", import.meta.url);
const callbackUrl = new URL("../callback.html", here);

/** True when served from localhost, i.e. the development exception applies. */
export const isLocalDev = (hostname) =>
  hostname === "localhost" || hostname === "127.0.0.1";

/**
 * Build the client_id for a given host and callback URL.
 *
 * Kept pure and exported so js/config.test.js can check both branches without
 * a browser. The rules matter: the authorization server verifies the scheme is
 * http, the hostname is exactly `localhost`, no port is present, and the path
 * is empty.
 */
export function clientIdFor(hostname, callbackHref) {
  if (!isLocalDev(hostname)) {
    // The metadata lives beside config.js?v=ec9c1243, i.e. under js/, while the callback
    // sits at the app root — so resolve from the root and add the segment.
    return new URL("js/oauth-client-metadata.json", new URL(".", callbackHref)).href;
  }
  const params = new URLSearchParams();
  params.append("redirect_uri", callbackHref);       // repeatable per spec
  return `http://localhost?${params.toString()}`;
}

/**
 * Local development mode.
 *
 * Verified against bsky.social: PAR accepts this client_id and returns a real
 * request_uri, so the whole flow can be exercised on http://127.0.0.1.
 *
 * The limitation is scope. In this mode the authorization server constructs the
 * client metadata itself and declares only `atproto`. Requesting
 * `transition:generic` fails with
 *   invalid_scope: Scope "transition:generic" is not declared in the client metadata
 * A local token may therefore not authorize AppView calls such as searchPosts.
 * Use a tunnel when the data calls themselves need testing (see README).
 */
export const DEV = {
  mode: isLocalDev(loc.hostname),
  scope: "atproto",
};

export const APP = {
  /** URL of the metadata document, or the localhost client_id. */
  clientId: clientIdFor(loc.hostname, callbackUrl.href),
  /** Where the auth server sends the browser back. */
  redirectUri: callbackUrl.href,
  /** Where to go after a successful login. */
  afterLogin: new URL("../personal.html", here).href,
  /**
   * atproto is required; transition:generic reaches the endpoints the PDS
   * proxies. Locally only atproto is available — see DEV.
   */
  scope: DEV.mode ? DEV.scope : "atproto transition:generic",
  /** Public AppView, used only for anonymous handle→DID resolution. */
  publicApi: "https://public.api.bsky.app/xrpc",
  /** Pre-computed community distribution, for the percentile standings. */
  baselineUrl: new URL("baseline.json?v=ea5b60e2", here).href,
};

export class ConfigError extends Error {}

/**
 * Confirm the client is configured for wherever it is being served.
 * Throws a ConfigError with instructions rather than letting the auth server
 * fail with `invalid_client_metadata`.
 */
export async function verifyConfig() {
  if (!loc.protocol.startsWith("http")) {
    throw new ConfigError(
      "Esta página precisa ser servida por http(s) — OAuth não funciona em file://. " +
      "Use GitHub Pages ou `python3 -m http.server`.");
  }

  if (DEV.mode) {
    const u = new URL(APP.clientId);
    if (u.port) {
      throw new ConfigError("Em modo local o client_id não pode ter porta.");
    }
    if (u.pathname !== "/") {
      throw new ConfigError("Em modo local o caminho do client_id deve ser '/'.");
    }
    if (!APP.clientId.includes("redirect_uri=")) {
      throw new ConfigError("Em modo local o client_id precisa declarar redirect_uri.");
    }
    return { client_id: APP.clientId, scope: APP.scope, dev: true };
  }

  let meta;
  try {
    const res = await fetch(APP.clientId);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    meta = await res.json();
  } catch (e) {
    throw new ConfigError(
      `Não consegui ler ${APP.clientId} (${e.message}).\n` +
      "Mova o arquivo oauth-client-metadata.json para esse caminho.");
  }
  if (meta.client_id !== APP.clientId) {
    throw new ConfigError(
      `O metadata declara client_id="${meta.client_id}" mas está servido em ` +
      `${APP.clientId}.\nOs dois precisam ser idênticos — edite o arquivo.`);
  }
  const redirects = meta.redirect_uris || [];
  if (!redirects.includes(APP.redirectUri)) {
    throw new ConfigError(
      `O metadata lista ${JSON.stringify(redirects)} mas o retorno será ` +
      `${APP.redirectUri}.\nAdicione esse valor em redirect_uris.`);
  }
  return meta;
}
