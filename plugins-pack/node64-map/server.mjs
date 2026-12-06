// plugins-pack/_shared/insecure-fetch.ts
import http from "node:http";
import https from "node:https";
import nodeFetch from "node-fetch";

// plugins-pack/_shared/ssrf.ts
import net2 from "node:net";
import { lookup as dnsLookup } from "node:dns";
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
function ssrfGuardedLookup(hostname, options, callback) {
  let cb = callback;
  let opts = {};
  if (typeof options === "function") cb = options;
  else if (typeof options === "number") opts = { family: options };
  else if (options && typeof options === "object") opts = options;
  dnsLookup(hostname, { ...opts, all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err);
    const list = addrs ?? [];
    if (list.length === 0) return cb(new UnsafeOutboundUrlError("dns_lookup_failed"));
    for (const a of list) {
      const reason = ipBlockReason(a.address);
      if (reason) return cb(new UnsafeOutboundUrlError(reason === "blocked_ip" ? "blocked_ip_resolved" : reason));
    }
    if (opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

// plugins-pack/_shared/insecure-fetch.ts
async function fetchChecked(url, init = {}, opts = {}) {
  assertUpstreamHostUp(url);
  await assertSafeOutboundUrlResolved(url);
  const isHttps = url.toLowerCase().startsWith("https:");
  const agentOpts = { lookup: ssrfGuardedLookup };
  const agent = isHttps ? new https.Agent({ ...agentOpts, ...opts.insecureTls === true ? { rejectUnauthorized: false } : {} }) : new http.Agent(agentOpts);
  let res;
  try {
    res = await nodeFetch(url, {
      ...init,
      redirect: init.redirect === "error" ? "error" : "manual",
      agent
    });
  } catch (e) {
    noteUpstreamError(url, e);
    throw e;
  }
  noteUpstreamOk(url);
  return res;
}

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

// plugins-pack/_shared/node64.ts
var NODE64_TIMEOUT_MS = 1e4;
var Node64Error = class extends Error {
  constructor(code, status, detail) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
};
function n64Num(v) {
  const x = typeof v === "number" ? v : Number(String(v ?? ""));
  return Number.isFinite(x) ? x : 0;
}
function n64Str(v, max = 200) {
  const s = typeof v === "string" ? v : v == null ? "" : String(v);
  return s.length > max ? s.slice(0, max) : s;
}
function n64Obj(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
}
function n64Arr(v) {
  return Array.isArray(v) ? v : [];
}
function normalizeNode64Base(raw) {
  let t = raw.trim().replace(/\/+$/, "");
  if (!t) throw new Node64Error("missing_url", 400);
  if (!/^https?:\/\//i.test(t)) t = `http://${t}`;
  let u;
  try {
    u = new URL(t);
  } catch {
    throw new Node64Error("invalid_url", 400);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Node64Error("invalid_url", 400);
  if (!u.port && !/\.[a-z]{2,}$/i.test(u.hostname)) u.port = "8080";
  return `${u.protocol}//${u.host}`;
}
async function readNode64Request(req) {
  if (req.method !== "POST") throw new Node64Error("method_not_allowed", 405);
  let body;
  try {
    body = await req.json();
  } catch {
    throw new Node64Error("invalid_json", 400);
  }
  const base = normalizeNode64Base(n64Str(body.url, 300));
  const key = openSealedSecret(n64Str(body.apiKey, 300).trim());
  if (!key) throw new Node64Error("missing_key", 400);
  if (!/^node64_[A-Za-z0-9_-]{8,}$/.test(key)) throw new Node64Error("invalid_key", 400);
  return { conn: { base, key }, body };
}
async function call(conn, method, path, signal, body) {
  const headers = {
    Authorization: `Bearer ${conn.key}`,
    Accept: "application/json",
    "X-Agent-Actor": "selfdashboard"
  };
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetchChecked(
    `${conn.base}/api${path}`,
    { method, headers, signal, redirect: "error", body: body ? JSON.stringify(body) : void 0 },
    { insecureTls: conn.base.startsWith("https:") }
  );
  if (res.status === 401) throw new Node64Error("unauthorized", 401);
  if (res.status === 403) throw new Node64Error("forbidden", 403);
  if (res.status === 404) throw new Node64Error("module_off", 404, path);
  if (res.status === 429) throw new Node64Error("rate_limited", 429);
  if (!res.ok) throw new Node64Error("upstream_error", 502, `HTTP ${res.status}`);
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Node64Error("invalid_response", 502);
  }
}
function n64Get(conn, path, signal) {
  return call(conn, "GET", path, signal);
}
async function n64Try(p, fallback) {
  try {
    return await p;
  } catch (e) {
    if (e instanceof Node64Error && (e.code === "unauthorized" || e.code === "forbidden")) throw e;
    return fallback;
  }
}
async function handleNode64(pluginId, req, work2) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), NODE64_TIMEOUT_MS);
  try {
    const { conn, body } = await readNode64Request(req);
    const data = await work2(conn, body, ac.signal);
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof Node64Error) {
      if (e.status >= 500) void logPluginApiFailure(pluginId, "request", e.code, { detail: e.detail });
      return Response.json({ error: e.code, detail: e.detail }, { status: e.status });
    }
    if (e instanceof UnsafeOutboundUrlError) {
      return Response.json({ error: "blocked_url", detail: e.message }, { status: 400 });
    }
    if (e instanceof Error && e.name === "AbortError") {
      void logPluginApiFailure(pluginId, "request", "timeout");
      return Response.json({ error: "timeout" }, { status: 504 });
    }
    void logPluginApiFailure(pluginId, "request", "network_error", {
      message: e instanceof Error ? e.message : String(e)
    });
    return Response.json({ error: "network_error" }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}

// plugins-pack/node64-map/server.ts
var dynamic = "force-dynamic";
function kindGroup(kind, group) {
  if (group === "login" || /bruteforce|login|auth/.test(kind)) return "login";
  if (/exploit|rce|traversal|inject/.test(kind)) return "exploit";
  if (group === "scan" || /scan|probe/.test(kind)) return "scan";
  return "other";
}
function severity(kinds) {
  if (kinds.has("exploit") || kinds.has("login")) return "crit";
  if (kinds.has("scan")) return "warn";
  return "info";
}
async function work(conn, body, signal) {
  const range = ["1h", "24h", "7d"].includes(String(body.range)) ? String(body.range) : "24h";
  const minutes = range === "1h" ? 60 : 1440;
  const [live, stats, hp] = await Promise.all([
    n64Get(conn, `/honeypot/live?minutes=${minutes}`, signal),
    range === "1h" ? Promise.resolve({}) : n64Try(n64Get(conn, `/honeypot/stats?since=${range}&top=60`, signal), {}),
    n64Try(n64Get(conn, "/cdn64/honeypot", signal), {})
  ]);
  const lv = n64Obj(live);
  const events = n64Arr(lv.events).map(n64Obj);
  const kindsByCc = /* @__PURE__ */ new Map();
  const liveCount = /* @__PURE__ */ new Map();
  const ips = /* @__PURE__ */ new Set();
  for (const e of events) {
    const cc = n64Str(e.cc, 2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc)) continue;
    const g = kindGroup(n64Str(e.kind, 40), n64Str(e.group, 20));
    kindsByCc.set(cc, (kindsByCc.get(cc) ?? /* @__PURE__ */ new Set()).add(g));
    liveCount.set(cc, (liveCount.get(cc) ?? 0) + 1);
    ips.add(n64Str(e.ip, 64));
  }
  const st = n64Obj(stats);
  const byCountry = n64Arr(st.by_country).map(n64Obj);
  const counts = /* @__PURE__ */ new Map();
  if (range === "1h" || !byCountry.length) for (const [cc, n] of liveCount) counts.set(cc, n);
  else
    for (const c of byCountry) {
      const cc = n64Str(c.key, 2).toUpperCase();
      if (/^[A-Z]{2}$/.test(cc)) counts.set(cc, n64Num(c.count));
    }
  const points = [...counts.entries()].map(([cc, count]) => ({ cc, count, severity: severity(kindsByCc.get(cc) ?? /* @__PURE__ */ new Set()) })).sort((a, b) => b.count - a.count).slice(0, 80);
  const recent = events.slice(0, 12).map((e) => ({
    t: n64Num(e.t),
    cc: n64Str(e.cc, 2).toUpperCase(),
    ip: n64Str(e.ip, 64),
    kind: kindGroup(n64Str(e.kind, 40), n64Str(e.group, 20)),
    port: n64Num(e.port)
  }));
  const blocks = n64Arr(n64Obj(hp).blocks);
  return {
    range,
    home: n64Str(n64Obj(lv.target).cc, 2).toUpperCase() || "DE",
    attacks: range === "1h" || !byCountry.length ? events.length : n64Num(st.events),
    sources: range === "1h" || !byCountry.length ? ips.size : n64Num(st.sources),
    countries: counts.size,
    banned: blocks.length,
    points,
    recent
  };
}
function node64MapServer(ctx) {
  return handleNode64("node64-map", ctx.request, work);
}
export {
  node64MapServer as default,
  dynamic
};
