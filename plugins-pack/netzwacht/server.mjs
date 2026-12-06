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
async function fetchCheckedJson(url, init = {}, opts = {}) {
  const res = await fetchChecked(url, init, opts);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text, res };
}

// plugins-pack/_shared/plugin-server-cache.ts
function createPluginServerCache(options) {
  const maxEntries = Math.max(1, options.maxEntries ?? 32);
  const ttlMs = Math.max(0, options.ttlMs);
  const cache2 = /* @__PURE__ */ new Map();
  function evictIfNeeded() {
    while (cache2.size >= maxEntries) {
      const first = cache2.keys().next().value;
      if (!first) break;
      cache2.delete(first);
    }
  }
  return {
    get(key) {
      const entry = cache2.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expires) {
        cache2.delete(key);
        return null;
      }
      return entry.data;
    },
    set(key, data) {
      if (ttlMs <= 0) return;
      evictIfNeeded();
      cache2.set(key, { expires: Date.now() + ttlMs, data });
    },
    delete(key) {
      cache2.delete(key);
    },
    clear() {
      cache2.clear();
    }
  };
}

// plugins-pack/_shared/plugin-stale-cache.ts
import { createHash } from "node:crypto";
function staleCacheKey(...parts) {
  return createHash("sha1").update(JSON.stringify(parts)).digest("hex");
}
async function snapshot(res) {
  const headers = [];
  res.headers.forEach((value, name) => {
    if (name !== "set-cookie" && name !== "content-length") headers.push([name, value]);
  });
  return { status: res.status, headers, body: await res.text() };
}
function toResponse(snap, cache2, ageMs) {
  const headers = new Headers(snap.headers);
  headers.set("X-SD-Cache", cache2);
  headers.set("X-SD-Data-Age", String(Math.round(ageMs / 1e3)));
  return new Response(snap.body, { status: snap.status, headers });
}
function staleOverride() {
  const raw = process.env.SELFDASHBOARD_STALE_MAX_MS;
  const n = raw === void 0 || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function createPluginStaleCache(options) {
  const freshMs = Math.max(0, options.freshMs);
  const staleMs = Math.max(freshMs, staleOverride() ?? options.staleMs);
  const maxEntries = Math.max(1, options.maxEntries ?? 32);
  const label = options.label ?? "plugin";
  const maxWaitMs = Math.max(0, options.maxWaitMs ?? 0);
  const entries = /* @__PURE__ */ new Map();
  const inflight = /* @__PURE__ */ new Map();
  const scheduled = /* @__PURE__ */ new Map();
  let generation = 0;
  function store2(key, snap, cacheable) {
    if (snap.status < 200 || snap.status >= 300) return;
    if (cacheable) {
      try {
        if (!cacheable(snap.body)) return;
      } catch {
        return;
      }
    }
    entries.delete(key);
    while (entries.size >= maxEntries) {
      const first = entries.keys().next().value;
      if (first === void 0) break;
      entries.delete(first);
    }
    entries.set(key, { snap, at: Date.now() });
  }
  function load(key, loader, cacheable) {
    const running = inflight.get(key);
    if (running) return running;
    const gen = generation;
    const p = Promise.resolve().then(loader).then(snapshot).then((snap) => {
      if (gen === generation) store2(key, snap, cacheable);
      return snap;
    }).finally(() => {
      if (inflight.get(key) === p) inflight.delete(key);
    });
    inflight.set(key, p);
    return p;
  }
  return {
    async respond(key, loader, opts) {
      const cached = entries.get(key);
      if (cached) {
        const age = Date.now() - cached.at;
        if (age < freshMs) return toResponse(cached.snap, "hit", age);
        if (age < staleMs && maxWaitMs > 0) {
          const pending = load(key, loader, opts?.cacheable).catch((e) => {
            console.warn(
              `[SelfDashboard][stale-cache] ${label}: Refresh fehlgeschlagen`,
              e instanceof Error ? e.message : e
            );
            return null;
          });
          let timer;
          const fresh = await Promise.race([
            pending,
            new Promise((resolve) => {
              timer = setTimeout(() => resolve(null), maxWaitMs);
            })
          ]);
          clearTimeout(timer);
          if (fresh) return toResponse(fresh, "refresh", 0);
          return toResponse(cached.snap, "stale", age);
        }
        if (age < staleMs) {
          if (!scheduled.has(key)) {
            scheduled.set(
              key,
              setTimeout(() => {
                scheduled.delete(key);
                void load(key, loader, opts?.cacheable).catch((e) => {
                  console.warn(
                    `[SelfDashboard][stale-cache] ${label}: Hintergrund-Refresh fehlgeschlagen`,
                    e instanceof Error ? e.message : e
                  );
                });
              }, 0)
            );
          }
          return toResponse(cached.snap, "stale", age);
        }
        entries.delete(key);
      }
      const snap = await load(key, loader, opts?.cacheable);
      return toResponse(snap, "miss", 0);
    },
    clear() {
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
      entries.clear();
      inflight.clear();
      generation += 1;
    }
  };
}

// plugins-pack/netzwacht/server.ts
var dynamic = "force-dynamic";
var FETCH_TIMEOUT_MS = 1e4;
var cache = createPluginStaleCache({ freshMs: 5e3, staleMs: 10 * 6e4, maxEntries: 8, label: "netzwacht" });
function num(v) {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : Number(String(v));
  return Number.isFinite(n) ? n : 0;
}
function str(v) {
  return typeof v === "string" ? v.trim() : "";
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
function basicAuth(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}
async function fetchNtopng(base, auth, ifid, signal) {
  const init = { headers: { Accept: "application/json", Authorization: auth }, signal };
  const [ifaceRes, hostsRes] = await Promise.all([
    fetchCheckedJson(`${base}/lua/rest/v2/get/interface/data.lua?ifid=${ifid}`, init),
    fetchCheckedJson(
      `${base}/lua/rest/v2/get/host/active.lua?ifid=${ifid}&perPage=5&sortColumn=column_traffic&sortOrder=desc&mode=local`,
      init
    )
  ]);
  if (ifaceRes.status === 401 || ifaceRes.status === 403 || ifaceRes.status >= 300 && ifaceRes.status < 400) {
    void logPluginApiFailure("netzwacht", "ntopng-auth", `status_${ifaceRes.status}`);
    return { ok: false, error: "auth_failed" };
  }
  if (!ifaceRes.ok || !isObject(ifaceRes.json)) {
    void logPluginApiFailure("netzwacht", "ntopng", `http_${ifaceRes.status}`);
    return { ok: false, error: "upstream_error" };
  }
  const iface = isObject(ifaceRes.json.rsp) ? ifaceRes.json.rsp : {};
  const topHosts = [];
  if (hostsRes.ok && isObject(hostsRes.json) && isObject(hostsRes.json.rsp)) {
    const data = hostsRes.json.rsp.data;
    if (Array.isArray(data)) {
      for (const h of data) {
        if (!isObject(h)) continue;
        const thpt = isObject(h.thpt) ? h.thpt : {};
        const bytes = isObject(h.bytes) ? h.bytes : {};
        topHosts.push({
          ip: str(h.ip),
          name: str(h.name),
          mac: str(h.mac),
          bps: num(thpt.bps),
          totalBytes: num(bytes.total),
          score: num(h.score)
        });
      }
    }
  }
  return {
    ok: true,
    throughputBps: num(iface.throughput_bps),
    numLocalHosts: num(iface.num_local_hosts),
    numHosts: num(iface.num_hosts),
    alertedFlows: num(iface.alerted_flows),
    engagedAlerts: num(iface.engaged_alerts),
    topHosts
  };
}
async function fetchSuricata(alertsUrl, token, maxAlerts, importantOnly, signal) {
  const base = normalizeBase(alertsUrl);
  const res = await fetchCheckedJson(`${base}/alerts?limit=${Math.max(50, maxAlerts)}&minsev=${importantOnly ? 2 : 0}`, {
    headers: { Accept: "application/json", "X-Api-Token": token },
    signal
  });
  if (res.status === 401) {
    void logPluginApiFailure("netzwacht", "alert-api-auth", "token_rejected");
    return { ok: false, configured: true, error: "alerts_auth_failed" };
  }
  if (!res.ok || !isObject(res.json)) {
    void logPluginApiFailure("netzwacht", "alert-api", `http_${res.status}`);
    return { ok: false, configured: true, error: "alerts_upstream_error" };
  }
  const summary = isObject(res.json.summary) ? res.json.summary : {};
  const h24raw = isObject(summary.h24) ? summary.h24 : {};
  const alerts = [];
  if (Array.isArray(res.json.alerts)) {
    for (const a of res.json.alerts) {
      if (!isObject(a)) continue;
      alerts.push({
        ts: str(a.ts),
        sig: str(a.sig),
        cat: str(a.cat),
        sev: num(a.sev) || 3,
        src: str(a.src),
        spt: a.spt == null ? null : num(a.spt),
        dst: str(a.dst),
        dpt: a.dpt == null ? null : num(a.dpt),
        proto: str(a.proto)
      });
    }
  }
  return {
    ok: true,
    configured: true,
    h24: {
      high: num(h24raw.high),
      medium: num(h24raw.medium),
      low: num(h24raw.low),
      total: num(h24raw.total)
    },
    latest: typeof summary.latest === "string" ? summary.latest : null,
    alerts
  };
}
async function handlePost(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  let ntopngBase;
  try {
    ntopngBase = normalizeBase(String(body.ntopngUrl ?? ""));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "invalid_url" }, { status: 400 });
  }
  const username = String(body.username ?? "").trim();
  const password = openSealedSecret(String(body.password ?? "").trim());
  if (!username || !password) {
    return Response.json({ error: "missing_credentials" }, { status: 400 });
  }
  const ifid = Math.max(0, num(body.ifid));
  const alertsUrl = String(body.alertsUrl ?? "").trim();
  const alertsToken = openSealedSecret(String(body.alertsToken ?? "").trim());
  const maxAlerts = Math.min(25, Math.max(1, num(body.maxAlerts) || 6));
  const importantOnly = body.importantOnly !== false;
  const cacheKey = staleCacheKey(ntopngBase, ifid, alertsUrl, maxAlerts, importantOnly, username, body.password, body.alertsToken);
  return cache.respond(
    cacheKey,
    () => loadPayload(ntopngBase, username, password, ifid, alertsUrl, alertsToken, maxAlerts, importantOnly),
    {
      cacheable: (text) => {
        const p = JSON.parse(text);
        return Boolean(p.ntopng?.ok || p.suricata?.ok);
      }
    }
  );
}
async function loadPayload(ntopngBase, username, password, ifid, alertsUrl, alertsToken, maxAlerts, importantOnly) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const auth = basicAuth(username, password);
    const [ntopngResult, suricataResult] = await Promise.allSettled([
      fetchNtopng(ntopngBase, auth, ifid, ac.signal),
      alertsUrl && alertsToken ? fetchSuricata(alertsUrl, alertsToken, maxAlerts, importantOnly, ac.signal) : Promise.resolve({ ok: false, configured: false })
    ]);
    const payload = {
      ntopng: ntopngResult.status === "fulfilled" ? ntopngResult.value : { ok: false, error: settleError(ntopngResult.reason) },
      suricata: suricataResult.status === "fulfilled" ? suricataResult.value : { ok: false, configured: true, error: settleError(suricataResult.reason) }
    };
    return Response.json(payload);
  } finally {
    clearTimeout(t);
  }
}
function settleError(e) {
  if (e instanceof UnsafeOutboundUrlError) return "blocked_url";
  if (e instanceof Error && e.name === "AbortError") return "timeout";
  void logPluginApiFailure("netzwacht", "request", e instanceof Error ? e.message : String(e));
  return "network_error";
}
var ipInfoCache = createPluginServerCache({ ttlMs: 10 * 6e4, maxEntries: 64 });
function isPrivateIp(ip) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.|fe80:|fd|::1)/i.test(ip);
}
function isValidIp(ip) {
  return /^[0-9a-fA-F.:]{3,45}$/.test(ip);
}
async function lookupRdns(ip) {
  try {
    const dns = await import("node:dns/promises");
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3e3))
    ]);
    return Array.isArray(names) && names.length > 0 ? names[0] : null;
  } catch {
    return null;
  }
}
async function lookupGeo(ip, signal) {
  try {
    const res = await fetchCheckedJson(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,city,isp,org,as`,
      { headers: { Accept: "application/json" }, signal }
    );
    if (!res.ok || !isObject(res.json) || res.json.status !== "success") return null;
    const g = res.json;
    return {
      country: str(g.country),
      countryCode: str(g.countryCode),
      city: str(g.city),
      isp: str(g.isp),
      org: str(g.org),
      as: str(g.as)
    };
  } catch {
    return null;
  }
}
async function lookupCrowdsec(ip) {
  try {
    const [{ default: Database }, fs] = await Promise.all([import("better-sqlite3"), import("node:fs")]);
    const dbPath = process.env.CROWDSEC_DB_PATH || "/crowdsec-data/crowdsec.db";
    if (!fs.existsSync(dbPath)) return null;
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const row = db.prepare(
        "SELECT scenario, until FROM decisions WHERE value = ? AND (until IS NULL OR until > datetime('now')) ORDER BY until DESC LIMIT 1"
      ).get(ip);
      return { banned: Boolean(row), scenario: str(row?.scenario), until: str(row?.until) };
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
async function lookupAlertStats(alertsUrl, token, ip, sig, signal) {
  try {
    const base = normalizeBase(alertsUrl);
    const res = await fetchCheckedJson(
      `${base}/stats?ip=${encodeURIComponent(ip)}&sig=${encodeURIComponent(sig)}`,
      { headers: { Accept: "application/json", "X-Api-Token": token }, signal }
    );
    if (!res.ok || !isObject(res.json)) return null;
    return { ip24h: num(res.json.ip24h), sig24h: num(res.json.sig24h) };
  } catch {
    return null;
  }
}
async function handleIpInfoPost(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const ip = String(body.ip ?? "").trim();
  if (!isValidIp(ip)) return Response.json({ error: "invalid_ip" }, { status: 400 });
  const sig = String(body.sig ?? "").trim().slice(0, 200);
  const alertsUrl = String(body.alertsUrl ?? "").trim();
  const alertsToken = openSealedSecret(String(body.alertsToken ?? "").trim());
  const pub = !isPrivateIp(ip);
  const cacheKey = `ipinfo|${ip}|${sig}`;
  const cached = ipInfoCache.get(cacheKey);
  if (cached) return Response.json(cached);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 8e3);
  try {
    const [rdns, geo, crowdsec, stats] = await Promise.all([
      pub ? lookupRdns(ip) : Promise.resolve(null),
      pub ? lookupGeo(ip, ac.signal) : Promise.resolve(null),
      pub ? lookupCrowdsec(ip) : Promise.resolve(null),
      alertsUrl && alertsToken ? lookupAlertStats(alertsUrl, alertsToken, ip, sig, ac.signal) : Promise.resolve(null)
    ]);
    const payload = { ip, isPublic: pub, rdns, geo, crowdsec, stats };
    ipInfoCache.set(cacheKey, payload);
    return Response.json(payload);
  } finally {
    clearTimeout(t);
  }
}
async function handleNetzwachtPluginRequest(req, path) {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  if (path[0] === "ipinfo") return handleIpInfoPost(req);
  return handlePost(req);
}
function netzwachtServerHandler(ctx) {
  return handleNetzwachtPluginRequest(ctx.request, ctx.path);
}
export {
  netzwachtServerHandler as default,
  dynamic
};
