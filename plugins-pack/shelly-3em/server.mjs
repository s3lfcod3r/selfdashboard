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

// plugins-pack/_shared/shelly.ts
import crypto from "node:crypto";
import { existsSync as existsSync2, mkdirSync, readFileSync as readFileSync2, renameSync, writeFileSync as writeFileSync2 } from "node:fs";
import { dirname, join as join3 } from "node:path";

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

// plugins-pack/_shared/shelly.ts
var ShellyAuthError = class extends Error {
  constructor() {
    super("auth_failed");
    this.name = "ShellyAuthError";
  }
};
var SHELLY_TIMEOUT_MS = 8e3;
var MAX_PASSWORD_LEN = 2e3;
function str(v) {
  return typeof v === "string" ? v.trim() : v != null ? String(v).trim() : "";
}
function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function mapShellyError(e) {
  if (e instanceof ShellyAuthError) return "auth_failed";
  if (e instanceof UnsafeOutboundUrlError) return "blocked_url";
  if (e instanceof Error && e.name === "AbortError") return "timeout";
  return "unreachable";
}
function toDevice(raw) {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw;
  const ip = str(o.ip);
  if (!ip) return null;
  const dev = { id: str(o.id) || ip, name: str(o.name), ip };
  const password = typeof o.password === "string" ? o.password.slice(0, MAX_PASSWORD_LEN) : "";
  if (password) dev.password = password;
  return dev;
}
function parseDevices(raw, maxDevices) {
  let arr = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, maxDevices).map(toDevice).filter((d) => d !== null);
}
function normalizeShellyBase(raw) {
  const s = (raw ?? "").trim();
  if (!s) throw new Error("missing_ip");
  const withProto = /^https?:\/\//i.test(s) ? s : `http://${s}`;
  const u = new URL(withProto);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("invalid_ip");
  u.pathname = "";
  u.search = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}
function sha256Hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}
function safeParam(v) {
  if (v == null) return null;
  return /["\r\n]/.test(v) ? null : v;
}
function parseAuthParams(header) {
  const out = {};
  const re = /(\w+)=(?:"([^"]*)"|([^,\s]+))/g;
  let m;
  while (m = re.exec(header)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  }
  return out;
}
function buildDigestHeader(wwwAuth, method, uri, password) {
  const p = parseAuthParams(wwwAuth);
  const realm = safeParam(p.realm);
  const nonce = safeParam(p.nonce);
  if (!realm || !nonce) return null;
  const algo = (p.algorithm ?? "").toUpperCase();
  if (algo && algo !== "SHA-256") return null;
  if (p.qop && !p.qop.split(",").map((q) => q.trim()).includes("auth")) return null;
  const username = "admin";
  const nc = "00000001";
  const cnonce = crypto.randomBytes(8).toString("hex");
  const qop = "auth";
  const ha1 = sha256Hex(`${username}:${realm}:${password}`);
  const ha2 = sha256Hex(`${method}:${uri}`);
  const response = sha256Hex(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`);
  const parts = [
    `username="${username}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${uri}"`,
    "algorithm=SHA-256",
    `qop=${qop}`,
    `nc=${nc}`,
    `cnonce="${cnonce}"`,
    `response="${response}"`
  ];
  const opaque = safeParam(p.opaque);
  if (opaque) parts.push(`opaque="${opaque}"`);
  return `Digest ${parts.join(", ")}`;
}
async function shellyRpc(base, rpcPath, password, signal) {
  const uri = `/rpc/${rpcPath}`;
  const url = `${base}${uri}`;
  await assertSafeOutboundUrlResolved(url);
  let res = await fetchWithSsrfGuard(url, { method: "GET", cache: "no-store", signal });
  if (res.status === 401 && password) {
    const auth = buildDigestHeader(res.headers.get("www-authenticate") ?? "", "GET", uri, password);
    if (auth) {
      await assertSafeOutboundUrlResolved(url);
      res = await fetchWithSsrfGuard(url, {
        method: "GET",
        headers: { Authorization: auth },
        cache: "no-store",
        signal
      });
    }
  }
  if (res.status === 401) throw new ShellyAuthError();
  if (!res.ok) throw new Error(`http_${res.status}`);
  return await res.json();
}
var MAX_AGE_MS = 40 * 24 * 60 * 60 * 1e3;
var MIN_GAP_MS = 60 * 1e3;
var FINE_WINDOW_MS = 2 * 24 * 60 * 60 * 1e3;
var HOUR_MS = 60 * 60 * 1e3;
var DAY_MS = 24 * 60 * 60 * 1e3;
function startOfToday() {
  const d = /* @__PURE__ */ new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function historyPath(pluginId) {
  return join3(dataDir(), "plugins", pluginId, "energy.json");
}
function readHistory(pluginId) {
  const file = historyPath(pluginId);
  if (!existsSync2(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync2(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    void logPluginApiFailure(pluginId, "history", "corrupt_history_file");
    return {};
  }
}
function writeHistory(pluginId, data) {
  const file = historyPath(pluginId);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync2(tmp, JSON.stringify(data), "utf8");
  renameSync(tmp, file);
}
function compact(arr, now) {
  const cutoff = now - MAX_AGE_MS;
  const fineFrom = now - FINE_WINDOW_MS;
  const kept = [];
  const seenHour = /* @__PURE__ */ new Set();
  for (const s of arr) {
    if (s.t < cutoff) continue;
    if (s.t >= fineFrom) {
      kept.push(s);
      continue;
    }
    const bucket = Math.floor(s.t / HOUR_MS);
    if (!seenHour.has(bucket)) {
      seenHour.add(bucket);
      kept.push(s);
    }
  }
  return kept;
}
function recordEnergy(pluginId, samples) {
  const now = Date.now();
  const data = readHistory(pluginId);
  for (const [key, counters] of Object.entries(samples)) {
    const clean = {};
    for (const [name, wh] of Object.entries(counters)) {
      if (typeof wh === "number" && Number.isFinite(wh)) clean[name] = wh;
    }
    if (Object.keys(clean).length === 0) continue;
    const arr = data[key] ?? [];
    const last = arr[arr.length - 1];
    if (!last || now - last.t >= MIN_GAP_MS) arr.push({ t: now, c: clean });
    data[key] = arr;
  }
  for (const key of Object.keys(data)) {
    const compacted = compact(data[key], now);
    if (compacted.length === 0) delete data[key];
    else data[key] = compacted;
  }
  writeHistory(pluginId, data);
}
function sumWindow(snaps, counter, sinceMs) {
  let prev = null;
  let wh = 0;
  for (const snap of snaps) {
    const v = snap.c[counter];
    if (typeof v !== "number") continue;
    if (snap.t < sinceMs) {
      prev = v;
      continue;
    }
    if (prev != null && v >= prev) wh += v - prev;
    prev = v;
  }
  return wh / 1e3;
}
function windowsKwh(pluginId, deviceKey, counter, since) {
  const snaps = readHistory(pluginId)[deviceKey] ?? [];
  const out = {};
  for (const name of Object.keys(since)) {
    out[name] = sumWindow(snaps, counter, since[name]);
  }
  return out;
}
function energyWindows(pluginId, deviceKey, counter) {
  const now = Date.now();
  return windowsKwh(pluginId, deviceKey, counter, {
    today: startOfToday(),
    week: now - 7 * DAY_MS,
    month: now - 30 * DAY_MS
  });
}

// plugins-pack/shelly-3em/server.ts
var dynamic = "force-dynamic";
var PLUGIN_ID = "shelly-3em";
var MAX_DEVICES = 8;
function sumFields(obj, keys) {
  let total = 0;
  let seen = false;
  for (const k of keys) {
    const n = num(obj[k]);
    if (n != null) {
      total += n;
      seen = true;
    }
  }
  return seen ? total : null;
}
var PHASE_KEYS = ["a", "b", "c"];
function parsePhases(em) {
  return PHASE_KEYS.map((ph) => ({
    v: num(em[`${ph}_voltage`]),
    i: num(em[`${ph}_current`]),
    p: num(em[`${ph}_act_power`])
  }));
}
function parseCounters(emData) {
  const imp = num(emData.total_act) ?? sumFields(emData, ["a_total_act_energy", "b_total_act_energy", "c_total_act_energy"]);
  const exp = num(emData.total_act_ret) ?? sumFields(emData, ["a_total_act_ret_energy", "b_total_act_ret_energy", "c_total_act_ret_energy"]);
  return { imp, exp };
}
async function readDevice(dev, password, track, signal) {
  const base = normalizeShellyBase(dev.ip);
  const em = await shellyRpc(base, "EM.GetStatus?id=0", password, signal);
  const result = {
    id: dev.id,
    name: dev.name,
    online: true,
    totalPower: num(em.total_act_power),
    totalCurrent: num(em.total_current),
    phases: parsePhases(em)
  };
  let counters = { imp: null, exp: null };
  if (track) {
    try {
      const emData = await shellyRpc(base, "EMData.GetStatus?id=0", password, signal);
      counters = parseCounters(emData);
    } catch (e) {
      const code = mapShellyError(e);
      if (code !== "timeout") void logPluginApiFailure(PLUGIN_ID, "energy", `${code}:${dev.id}`);
    }
    result.energy = {
      importToday: 0,
      importWeek: 0,
      importMonth: 0,
      exportToday: 0,
      exportWeek: 0,
      exportMonth: 0
    };
  }
  return { result, counters };
}
async function handlePost(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const devices = parseDevices(body.devices, MAX_DEVICES);
  if (devices.length === 0) {
    return Response.json({ error: "no_devices" }, { status: 400 });
  }
  const password = openSealedSecret(str(body.password));
  const track = body.track === true;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), SHELLY_TIMEOUT_MS);
  try {
    const settled = await Promise.all(
      devices.map(async (dev) => {
        try {
          return await readDevice(dev, password, track, ac.signal);
        } catch (e) {
          const code = mapShellyError(e);
          if (code !== "timeout") void logPluginApiFailure(PLUGIN_ID, "status", `${code}:${dev.id}`);
          const result = {
            id: dev.id,
            name: dev.name,
            online: false,
            totalPower: null,
            totalCurrent: null,
            phases: [],
            error: code
          };
          return { result, counters: { imp: null, exp: null } };
        }
      })
    );
    if (track) {
      const samples = {};
      for (const { result, counters } of settled) {
        const c = {};
        if (counters.imp != null) c.imp = counters.imp;
        if (counters.exp != null) c.exp = counters.exp;
        if (Object.keys(c).length > 0) samples[result.id] = c;
      }
      if (Object.keys(samples).length > 0) recordEnergy(PLUGIN_ID, samples);
      for (const { result } of settled) {
        if (!result.energy) continue;
        const imp = energyWindows(PLUGIN_ID, result.id, "imp");
        const exp = energyWindows(PLUGIN_ID, result.id, "exp");
        result.energy = {
          importToday: imp.today,
          importWeek: imp.week,
          importMonth: imp.month,
          exportToday: exp.today,
          exportWeek: exp.week,
          exportMonth: exp.month
        };
      }
    }
    return Response.json({ devices: settled.map((s) => s.result) });
  } finally {
    clearTimeout(timer);
  }
}
function shelly3emServerHandler(ctx) {
  if (ctx.request.method !== "POST") {
    return Promise.resolve(Response.json({ error: "method_not_allowed" }, { status: 405 }));
  }
  return handlePost(ctx.request);
}
export {
  shelly3emServerHandler as default,
  dynamic
};
