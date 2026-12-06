// plugins-pack/_shared/log.ts
async function logPluginApiFailure(pluginId, operation, message, detail) {
  const extra = detail ? ` ${JSON.stringify(detail).slice(0, 500)}` : "";
  console.error(`[SelfDashboard][${pluginId}] ${operation}: ${message}${extra}`);
}

// plugins-pack/_shared/secret-crypto.ts
import { randomBytes, createCipheriv, createDecipheriv, scryptSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { join as join2 } from "node:path";

// plugins-pack/_shared/data-dir.ts
import { join } from "path";
function dataDir() {
  const raw = process.env.SELFDASHBOARD_DATA_DIR?.trim();
  if (raw) return raw;
  return join(process.cwd(), "data");
}

// plugins-pack/_shared/secret-crypto.ts
var ALGO = "aes-256-gcm";
var IV_LEN = 12;
var KEY_LEN = 32;
var LEGACY_SALT = "selfdashboard.calendar.v1";
var cachedPrimaryKey = null;
var cachedLegacyKey = null;
function keyMaterial() {
  const envKey = (process.env.SELFDASHBOARD_SECRET_KEY ?? process.env.SELFDASHBOARD_CALENDAR_KEY)?.trim();
  if (envKey) return envKey;
  const keyFile = join2(dataDir(), ".calendar-key");
  if (existsSync(keyFile)) return readFileSync(keyFile, "utf8").trim();
  const fresh = randomBytes(32).toString("base64");
  try {
    writeFileSync(keyFile, fresh, { flag: "wx" });
    try {
      chmodSync(keyFile, 384);
    } catch {
    }
    return fresh;
  } catch {
    if (existsSync(keyFile)) return readFileSync(keyFile, "utf8").trim();
    return fresh;
  }
}
function installSalt() {
  const saltFile = join2(dataDir(), ".secret-salt");
  try {
    if (existsSync(saltFile)) {
      const v = readFileSync(saltFile, "utf8").trim();
      if (v) return v;
    }
    const fresh = randomBytes(16).toString("hex");
    try {
      writeFileSync(saltFile, fresh, { flag: "wx" });
      try {
        chmodSync(saltFile, 384);
      } catch {
      }
      return fresh;
    } catch {
      const v = existsSync(saltFile) ? readFileSync(saltFile, "utf8").trim() : "";
      return v || LEGACY_SALT;
    }
  } catch {
    return LEGACY_SALT;
  }
}
function primaryKey() {
  if (!cachedPrimaryKey) cachedPrimaryKey = scryptSync(keyMaterial(), installSalt(), KEY_LEN);
  return cachedPrimaryKey;
}
function legacyKey() {
  if (!cachedLegacyKey) cachedLegacyKey = scryptSync(keyMaterial(), LEGACY_SALT, KEY_LEN);
  return cachedLegacyKey;
}
function decryptGcm(key, iv, enc, tag) {
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}
var TAG_LEN = 16;
var SEALED_SECRET_PREFIX = "sdsec1:";
function isSealedSecret(value) {
  return typeof value === "string" && value.startsWith(SEALED_SECRET_PREFIX);
}
function openSealedSecret(value) {
  if (!isSealedSecret(value)) return value;
  const buf = Buffer.from(value.slice(SEALED_SECRET_PREFIX.length), "base64");
  if (buf.length < IV_LEN + TAG_LEN + 1) return "";
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const enc = buf.subarray(IV_LEN + TAG_LEN);
  try {
    return decryptGcm(primaryKey(), iv, enc, tag);
  } catch {
    try {
      return decryptGcm(legacyKey(), iv, enc, tag);
    } catch {
      return "";
    }
  }
}

// plugins-pack/_shared/ssrf.ts
import net2 from "node:net";
import { lookup } from "node:dns/promises";

// plugins-pack/_shared/upstream-health.ts
import net from "node:net";
var DOWN_CODES = /* @__PURE__ */ new Set(["EHOSTUNREACH", "ENETUNREACH", "EHOSTDOWN", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT"]);
var PROBE_MS = 15e3;
var PROBE_TIMEOUT_MS = 4e3;
var STORE_KEY = "__sdUpstreamHealth";
function store() {
  const g = globalThis;
  let s = g[STORE_KEY];
  if (!s) {
    s = /* @__PURE__ */ new Map();
    g[STORE_KEY] = s;
  }
  return s;
}
function enabled() {
  return process.env.SELFDASHBOARD_HOST_DOWN_MS !== "0";
}
function target(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
    if (!host) return null;
    const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
    return { host, port };
  } catch {
    return null;
  }
}
function errorCode(e) {
  let cur = e;
  for (let i = 0; i < 4 && cur && typeof cur === "object"; i++) {
    const code = cur.code;
    if (typeof code === "string" && code) return code;
    cur = cur.cause;
  }
  return null;
}
function markUp(host) {
  if (store().delete(host)) {
    console.info(`[SelfDashboard][upstream] ${host} wieder erreichbar`);
  }
}
function startProbe(host, port, state) {
  state.probing = true;
  state.lastProbe = Date.now();
  let settled = false;
  const finish = (up) => {
    if (settled) return;
    settled = true;
    state.probing = false;
    socket.destroy();
    if (up) markUp(host);
  };
  const socket = net.connect({ host, port });
  socket.setTimeout(PROBE_TIMEOUT_MS);
  socket.once("connect", () => finish(true));
  socket.once("timeout", () => finish(false));
  socket.once("error", (err) => {
    const code = errorCode(err);
    finish(!code || !DOWN_CODES.has(code));
  });
}
var UpstreamHostDownError = class extends Error {
  constructor(host, code) {
    super(`host_down:${host} (${code}, cached)`);
    this.name = "UpstreamHostDownError";
    this.code = code;
  }
};
function assertUpstreamHostUp(url) {
  const t = target(url);
  if (!t) return;
  const state = store().get(t.host);
  if (!state) return;
  if (!state.probing && Date.now() - state.lastProbe >= PROBE_MS) {
    startProbe(t.host, t.port, state);
  }
  throw new UpstreamHostDownError(t.host, state.code);
}
function noteUpstreamError(url, err) {
  if (!enabled()) return;
  const code = errorCode(err);
  if (!code || !DOWN_CODES.has(code)) return;
  const t = target(url);
  if (!t) return;
  const hosts = store();
  const existing = hosts.get(t.host);
  if (existing) {
    existing.code = code;
    return;
  }
  console.warn(
    `[SelfDashboard][upstream] ${t.host} nicht erreichbar (${code}) \u2014 Anfragen werden sofort abgelehnt, Hintergrund-Probe alle ${PROBE_MS / 1e3}s`
  );
  hosts.set(t.host, { code, lastProbe: Date.now(), probing: false });
}
function noteUpstreamOk(url) {
  const t = target(url);
  if (t) markUp(t.host);
}

// plugins-pack/_shared/ssrf.ts
var BLOCKED_HOSTNAMES = /* @__PURE__ */ new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google",
  "instance-data"
]);
function ipv4Octets(ip) {
  if (!net2.isIPv4(ip)) return null;
  return ip.split(".").map(Number);
}
function hexPairToIpv4(rest) {
  if (net2.isIPv4(rest)) return rest;
  const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex) return null;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return `${hi >> 8 & 255}.${hi & 255}.${lo >> 8 & 255}.${lo & 255}`;
}
function embeddedIpv4(normalizedV6) {
  for (const prefix of ["::ffff:", "64:ff9b::", "::"]) {
    if (normalizedV6.startsWith(prefix)) {
      const v4 = hexPairToIpv4(normalizedV6.slice(prefix.length));
      if (v4) return v4;
    }
  }
  return null;
}
function isAlwaysBlockedIp(ip) {
  const o = ipv4Octets(ip);
  if (o) {
    const [a, b] = o;
    if (a === 0 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net2.isIPv6(ip)) {
    const v6 = ip.toLowerCase();
    if (v6 === "::" || v6 === "::1") return true;
    if (/^fe[89ab]/.test(v6)) return true;
    if (v6.startsWith("ff")) return true;
    if (v6.startsWith("fc") || v6.startsWith("fd")) return true;
    const embedded = embeddedIpv4(v6);
    if (embedded) return isAlwaysBlockedIp(embedded);
  }
  return false;
}
function isPrivateLanIp(ip) {
  let o = ipv4Octets(ip);
  if (!o && net2.isIPv6(ip)) {
    const embedded = embeddedIpv4(ip.toLowerCase());
    o = embedded ? ipv4Octets(embedded) : null;
  }
  if (!o) return false;
  const [a, b] = o;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}
function isTruthyEnv(v) {
  const s = v?.trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes";
}
function blockPrivateLanUrls() {
  return !isTruthyEnv(process.env.SELFDASHBOARD_ALLOW_PRIVATE_URLS);
}
function ipBlockReason(ip) {
  if (isAlwaysBlockedIp(ip)) return "blocked_ip";
  if (blockPrivateLanUrls() && isPrivateLanIp(ip)) return "private_ip_blocked";
  return null;
}
var UnsafeOutboundUrlError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "UnsafeOutboundUrlError";
  }
};
function hostOf(u) {
  return u.hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
}
function assertSafeOutboundUrl(urlStr) {
  let u;
  try {
    u = new URL(urlStr);
  } catch {
    throw new UnsafeOutboundUrlError("invalid_url");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new UnsafeOutboundUrlError("unsupported_protocol");
  }
  const host = hostOf(u).replace(/\.$/, "");
  if (!host) throw new UnsafeOutboundUrlError("missing_host");
  if (BLOCKED_HOSTNAMES.has(host)) throw new UnsafeOutboundUrlError("blocked_host");
  if (host.endsWith(".local") || host.endsWith(".internal")) {
    throw new UnsafeOutboundUrlError("blocked_host");
  }
  if (net2.isIP(host)) {
    const reason = ipBlockReason(host);
    if (reason) throw new UnsafeOutboundUrlError(reason);
    return;
  }
  if (host.endsWith(".localhost")) throw new UnsafeOutboundUrlError("blocked_host");
}
async function assertSafeOutboundUrlResolved(urlStr) {
  assertSafeOutboundUrl(urlStr);
  const host = hostOf(new URL(urlStr));
  if (net2.isIP(host)) return;
  let addrs;
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeOutboundUrlError("dns_lookup_failed");
  }
  if (addrs.length === 0) throw new UnsafeOutboundUrlError("dns_lookup_failed");
  for (const { address } of addrs) {
    const reason = ipBlockReason(address);
    if (reason) throw new UnsafeOutboundUrlError(reason === "blocked_ip" ? "blocked_ip_resolved" : reason);
  }
}
var CREDENTIAL_HEADER_RE = /auth|token|key|secret|pass|cookie|session|csrf|sid/i;
function withoutCredentialHeaders(headers) {
  const h = new Headers(headers);
  const names = [];
  h.forEach((_v, name) => names.push(name));
  for (const name of names) if (CREDENTIAL_HEADER_RE.test(name)) h.delete(name);
  return h;
}
async function fetchWithSsrfGuard(urlStr, init, maxRedirects = 5) {
  assertUpstreamHostUp(urlStr);
  await assertSafeOutboundUrlResolved(urlStr);
  let current = urlStr;
  let reqInit = { ...init };
  const dispatcher = ssrfDispatcher();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let resp;
    try {
      resp = await fetch(current, {
        ...reqInit,
        redirect: "manual",
        ...dispatcher ? { dispatcher } : {}
      });
    } catch (e) {
      noteUpstreamError(current, e);
      throw e;
    }
    noteUpstreamOk(current);
    if (resp.status < 300 || resp.status >= 400) return resp;
    const location = resp.headers.get("location");
    if (!location) return resp;
    const next = new URL(location, current);
    await assertSafeOutboundUrlResolved(next.href);
    if (next.origin !== new URL(current).origin) {
      reqInit = { ...reqInit, headers: withoutCredentialHeaders(reqInit.headers) };
    }
    const method = (reqInit.method ?? "GET").toUpperCase();
    if (resp.status === 303 || (resp.status === 301 || resp.status === 302) && method === "POST") {
      reqInit = { ...reqInit, method: "GET", body: void 0 };
    }
    current = next.href;
  }
  throw new UnsafeOutboundUrlError("too_many_redirects");
}
function ssrfDispatcher() {
  const bridge = globalThis.__selfDashboardSsrf;
  try {
    return bridge?.dispatcher?.() ?? null;
  } catch {
    return null;
  }
}

// plugins-pack/zoraxy/server.ts
var dynamic = "force-dynamic";
var FETCH_TIMEOUT_MS = 12e3;
function n(v) {
  const x = typeof v === "number" ? v : Number(String(v ?? ""));
  return Number.isFinite(x) ? x : 0;
}
function countList(v) {
  if (Array.isArray(v)) return v.length;
  if (isObject(v)) {
    let total = 0;
    let sawArray = false;
    for (const val of Object.values(v)) {
      if (Array.isArray(val)) {
        total += val.length;
        sawArray = true;
      }
    }
    return sawArray ? total : Object.keys(v).length;
  }
  return void 0;
}
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function normalizeBase(raw) {
  const t = raw.trim().replace(/\/+$/, "");
  if (!t) throw new Error("missing_url");
  const withProto = /^https?:\/\//i.test(t) ? t : `http://${t}`;
  const u = new URL(withProto);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("invalid_url");
  u.username = "";
  u.password = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}
function collectCookies(jar, res) {
  const headers = res.headers;
  let raw = [];
  if (typeof headers.getSetCookie === "function") {
    raw = headers.getSetCookie();
  } else {
    const single = res.headers.get("set-cookie");
    if (single) raw = [single];
  }
  for (const c of raw) {
    const pair = c.split(";", 1)[0]?.trim();
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    jar.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
}
function cookieHeader(jar) {
  return Array.from(jar, ([k, v]) => `${k}=${v}`).join("; ");
}
function extractCsrfToken(html) {
  const m = html.match(/name=["']zoraxy\.csrf\.Token["'][^>]*content=["']([^"']+)["']/i) || html.match(/content=["']([^"']+)["'][^>]*name=["']zoraxy\.csrf\.Token["']/i);
  return m ? m[1] : "";
}
async function readBody(res) {
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, text, json };
}
async function safeGet(base, path, jar, signal) {
  try {
    const res = await fetchWithSsrfGuard(`${base}${path}`, {
      method: "GET",
      headers: { Accept: "application/json", Cookie: cookieHeader(jar) },
      cache: "no-store",
      signal
    });
    const b = await readBody(res);
    return res.ok ? b.json : null;
  } catch {
    return null;
  }
}
function lastRecord(v) {
  let arr = v;
  if (isObject(v)) arr = v.Records ?? v.records ?? v.Logs ?? v.logs ?? v;
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const last = arr[arr.length - 1];
  return isObject(last) ? last : null;
}
function summarizeUptime(data) {
  let values;
  if (Array.isArray(data)) values = data;
  else if (isObject(data)) values = Object.values(data);
  else return null;
  let online = 0;
  let offline = 0;
  let monitored = 0;
  for (const v of values) {
    const rec = lastRecord(v);
    if (!rec) continue;
    monitored++;
    if (rec.Online === true) online++;
    else offline++;
  }
  if (monitored === 0) return null;
  return { uptimeOnline: online, uptimeOffline: offline, uptimeMonitored: monitored };
}
function summarizeHosts(list) {
  let active = 0;
  let disabled = 0;
  let upstreams = 0;
  for (const entry of list) {
    if (!isObject(entry)) continue;
    if (entry.Disabled === true) disabled++;
    else active++;
    if (Array.isArray(entry.ActiveOrigins)) upstreams += entry.ActiveOrigins.length;
  }
  return { total: list.length, active, disabled, upstreams };
}
async function handlePost(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  let base;
  try {
    base = normalizeBase(String(body.url ?? ""));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "invalid_url" }, { status: 400 });
  }
  const username = String(body.username ?? "").trim();
  const password = openSealedSecret(String(body.password ?? "").trim());
  if (!username || !password) {
    return Response.json(
      {
        error: "missing_credentials",
        detail: "Benutzer und Passwort (Web-UI-Login) in den Widget-Einstellungen eintragen."
      },
      { status: 400 }
    );
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  const jar = /* @__PURE__ */ new Map();
  try {
    const pageRes = await fetchWithSsrfGuard(
      `${base}/login.html`,
      { method: "GET", headers: { Accept: "text/html" }, cache: "no-store", signal: ac.signal }
    );
    collectCookies(jar, pageRes);
    const csrfToken = extractCsrfToken(await pageRes.text());
    const loginHeaders = {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    };
    if (csrfToken) loginHeaders["X-CSRF-Token"] = csrfToken;
    const jarBefore = cookieHeader(jar);
    if (jarBefore) loginHeaders.Cookie = jarBefore;
    const loginRes = await fetchWithSsrfGuard(
      `${base}/api/auth/login`,
      {
        method: "POST",
        headers: loginHeaders,
        body: new URLSearchParams({ username, password, rmbme: "true" }).toString(),
        cache: "no-store",
        signal: ac.signal
      }
    );
    collectCookies(jar, loginRes);
    const login = await readBody(loginRes);
    const loginErr = isObject(login.json) && typeof login.json.error === "string" ? login.json.error : "";
    if (loginErr) {
      void logPluginApiFailure("zoraxy", "auth", "auth_failed", { status: login.status, reason: loginErr });
      return Response.json(
        { error: "auth_failed", detail: `Zoraxy: "${loginErr}" (HTTP ${login.status})` },
        { status: 401 }
      );
    }
    if (!login.ok) {
      void logPluginApiFailure("zoraxy", "auth", "no_session", { status: login.status, hadToken: Boolean(csrfToken) });
      return Response.json(
        {
          error: "auth_failed",
          detail: `Login fehlgeschlagen (HTTP ${login.status}${csrfToken ? "" : ", kein CSRF-Token gefunden"}).`
        },
        { status: login.status === 403 ? 403 : 502 }
      );
    }
    const listRes = await fetchWithSsrfGuard(
      `${base}/api/proxy/list?type=host`,
      {
        method: "GET",
        headers: { Accept: "application/json", Cookie: cookieHeader(jar) },
        cache: "no-store",
        signal: ac.signal
      }
    );
    const list = await readBody(listRes);
    if (list.status === 401 || list.status === 403) {
      void logPluginApiFailure("zoraxy", "auth", "session_rejected", { status: list.status });
      return Response.json(
        { error: "auth_failed", detail: "Session abgelehnt \u2014 Berechtigungen des Zoraxy-Benutzers pr\xFCfen." },
        { status: list.status }
      );
    }
    if (!list.ok || !Array.isArray(list.json)) {
      const detail = isObject(list.json) && typeof list.json.error === "string" ? list.json.error : "";
      void logPluginApiFailure("zoraxy", "upstream", "bad_list", { status: list.status });
      return Response.json(
        { error: "upstream_error", detail: detail || `Host-Liste nicht lesbar (HTTP ${list.status}).` },
        { status: 502 }
      );
    }
    const payload = summarizeHosts(list.json);
    const want = Array.isArray(body.want) ? body.want : [];
    const jobs = [];
    if (want.includes("uptime")) {
      jobs.push(
        safeGet(base, "/api/utm/log", jar, ac.signal).then((j) => {
          const u = summarizeUptime(j);
          if (u) Object.assign(payload, u);
        })
      );
    }
    if (want.includes("stats")) {
      jobs.push(
        safeGet(base, "/api/stats/summary", jar, ac.signal).then((j) => {
          if (isObject(j)) {
            payload.requests = n(j.TotalRequest);
            payload.valid = n(j.ValidRequest);
            payload.blocked = n(j.ErrorRequest);
          }
        })
      );
    }
    if (want.includes("traffic")) {
      jobs.push(
        safeGet(base, "/api/stats/netstat", jar, ac.signal).then((j) => {
          if (isObject(j)) {
            payload.rxBits = n(j.RX);
            payload.txBits = n(j.TX);
          }
        })
      );
    }
    const countEndpoints = [
      ["redirects", "/api/redirect/list", "redirects"],
      ["streams", "/api/streamprox/config/list", "streams"],
      ["blacklist", "/api/blacklist/list", "blacklist"],
      ["whitelist", "/api/whitelist/list", "whitelist"]
    ];
    for (const [group, path, field] of countEndpoints) {
      if (!want.includes(group)) continue;
      jobs.push(
        safeGet(base, path, jar, ac.signal).then((j) => {
          const c = countList(j);
          if (c !== void 0) payload[field] = c;
        })
      );
    }
    if (jobs.length) await Promise.allSettled(jobs);
    return Response.json(payload);
  } catch (e) {
    if (e instanceof UnsafeOutboundUrlError) {
      void logPluginApiFailure("zoraxy", "request", `blocked_url:${e.message}`);
      return Response.json({ error: "blocked_url", detail: e.message }, { status: 400 });
    }
    if (e instanceof Error && e.name === "AbortError") {
      void logPluginApiFailure("zoraxy", "request", "timeout");
      return Response.json({ error: "timeout" }, { status: 504 });
    }
    void logPluginApiFailure("zoraxy", "request", "network_error", {
      message: e instanceof Error ? e.message : String(e)
    });
    return Response.json(
      { error: "network_error", detail: "Zoraxy nicht erreichbar \u2014 URL/Port pr\xFCfen (Standard 8000)." },
      { status: 502 }
    );
  } finally {
    clearTimeout(t);
  }
}
async function handleZoraxyPluginRequest(req, _path) {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  return handlePost(req);
}
function zoraxyServerHandler(ctx) {
  return handleZoraxyPluginRequest(ctx.request, ctx.path);
}
export {
  zoraxyServerHandler as default,
  dynamic
};
