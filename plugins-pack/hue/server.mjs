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

// plugins-pack/hue/server.ts
var dynamic = "force-dynamic";
var FETCH_TIMEOUT_MS = 1e4;
function hexToXy(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const intval = parseInt(m[1], 16);
  const gamma = (c) => c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92;
  const r = gamma((intval >> 16 & 255) / 255);
  const g = gamma((intval >> 8 & 255) / 255);
  const b = gamma((intval & 255) / 255);
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
  const sum = X + Y + Z;
  if (sum === 0) return [0.3127, 0.329];
  return [Number((X / sum).toFixed(4)), Number((Y / sum).toFixed(4))];
}
function xyToHex(xy) {
  if (!Array.isArray(xy) || xy.length < 2) return null;
  const x = Number(xy[0]);
  const y = Number(xy[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || y === 0) return null;
  const z = 1 - x - y;
  const Y = 1;
  const X = Y / y * x;
  const Z = Y / y * z;
  let r = X * 1.656492 - Y * 0.354851 - Z * 0.255038;
  let g = -X * 0.707196 + Y * 1.655397 + Z * 0.036152;
  let b = X * 0.051713 - Y * 0.121364 + Z * 1.01153;
  const max = Math.max(r, g, b);
  if (max > 1) {
    r /= max;
    g /= max;
    b /= max;
  }
  const rev = (c) => c <= 31308e-7 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  const cl = (c) => Math.max(0, Math.min(255, Math.round(rev(Math.max(0, c)) * 255)));
  return "#" + [cl(r), cl(g), cl(b)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v) {
  return typeof v === "string" ? v.trim() : v != null ? String(v).trim() : "";
}
function briToPct(bri) {
  const n = typeof bri === "number" ? bri : Number(bri);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n / 254 * 100)));
}
function pctToBri(pct) {
  return Math.max(1, Math.min(254, Math.round(pct / 100 * 254)));
}
function normalizeBridge(raw) {
  const s = raw.trim();
  if (!s) throw new Error("missing_url");
  const withProto = /^https?:\/\//i.test(s) ? s : `http://${s}`;
  const u = new URL(withProto);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("invalid_url");
  u.pathname = "";
  u.search = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}
function hueError(json) {
  if (Array.isArray(json) && json.length > 0 && isObject(json[0]) && isObject(json[0].error)) {
    const e = json[0].error;
    const type = Number(e.type);
    if (type === 1) return "auth_failed";
    if (type === 101) return "link_button";
    return str(e.description) || "hue_error";
  }
  return null;
}
async function hueFetch(url, init, signal) {
  const res = await fetchWithSsrfGuard(url, {
    method: init.method ?? "GET",
    headers: init.body ? { "Content-Type": "application/json" } : void 0,
    body: init.body,
    cache: "no-store",
    signal
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}
function supportsColor(type, state) {
  if ("xy" in state) return true;
  return /color/i.test(type) && !/temperature/i.test(type);
}
function mapLights(obj) {
  if (!isObject(obj)) return [];
  const out = [];
  for (const [id, raw] of Object.entries(obj)) {
    if (!isObject(raw)) continue;
    const state = isObject(raw.state) ? raw.state : {};
    const type = str(raw.type);
    const hasColor = supportsColor(type, state);
    out.push({
      id,
      name: str(raw.name) || `Lampe ${id}`,
      on: state.on === true,
      brightness: briToPct(state.bri),
      reachable: state.reachable !== false,
      kind: type || void 0,
      hasColor,
      color: hasColor ? xyToHex(state.xy) : null
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function mapGroups(obj) {
  if (!isObject(obj)) return [];
  const out = [];
  for (const [id, raw] of Object.entries(obj)) {
    if (!isObject(raw)) continue;
    const lights = Array.isArray(raw.lights) ? raw.lights : [];
    const type = str(raw.type);
    if (lights.length === 0 && type !== "Room" && type !== "Zone") continue;
    const state = isObject(raw.state) ? raw.state : {};
    const action = isObject(raw.action) ? raw.action : {};
    const hasColor = "xy" in action;
    out.push({
      id,
      name: str(raw.name) || `Gruppe ${id}`,
      on: state.any_on === true,
      brightness: briToPct(action.bri),
      reachable: true,
      kind: type || void 0,
      hasColor,
      color: hasColor ? xyToHex(action.xy) : null,
      roomClass: str(raw.class) || void 0
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function mapScenes(obj) {
  if (!isObject(obj)) return [];
  const out = [];
  for (const [id, raw] of Object.entries(obj)) {
    if (!isObject(raw)) continue;
    if (str(raw.type) !== "GroupScene") continue;
    const group = str(raw.group);
    if (!group) continue;
    out.push({ id, name: str(raw.name) || `Szene ${id}`, group });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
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
    base = normalizeBridge(String(body.url ?? ""));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "invalid_url" }, { status: 400 });
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    if (body.action === "pair") {
      const r = await hueFetch(
        `${base}/api`,
        { method: "POST", body: JSON.stringify({ devicetype: "selfdashboard#hue" }) },
        ac.signal
      );
      const err2 = hueError(r.json);
      if (err2 === "link_button") {
        return Response.json(
          { error: "link_button", detail: "Bridge-Knopf dr\xFCcken und innerhalb 30 s erneut koppeln." },
          { status: 409 }
        );
      }
      if (Array.isArray(r.json) && isObject(r.json[0]) && isObject(r.json[0].success)) {
        const username = str(r.json[0].success.username);
        if (username) return Response.json({ ok: true, apiKey: username });
      }
      return Response.json({ error: err2 || "pair_failed", detail: "Unerwartete Bridge-Antwort." }, { status: 502 });
    }
    const key = openSealedSecret(String(body.apiKey ?? ""));
    if (!key) return Response.json({ error: "missing_api_key" }, { status: 400 });
    if (!/^[A-Za-z0-9_-]+$/.test(key)) return Response.json({ error: "auth_failed" }, { status: 401 });
    if (body.action === "set") {
      const target2 = body.target === "light" ? "light" : "group";
      const id = str(body.id);
      if (!/^[0-9]+$/.test(id)) return Response.json({ error: "invalid_id" }, { status: 400 });
      if (typeof body.scene === "string" && body.scene) {
        if (!/^[A-Za-z0-9_-]+$/.test(body.scene)) return Response.json({ error: "invalid_scene" }, { status: 400 });
        const r2 = await hueFetch(`${base}/api/${key}/groups/${id}/action`, { method: "PUT", body: JSON.stringify({ scene: body.scene }) }, ac.signal);
        const err3 = hueError(r2.json);
        if (err3) {
          void logPluginApiFailure("hue", "scene", err3);
          return Response.json({ error: err3 }, { status: err3 === "auth_failed" ? 401 : 502 });
        }
        return Response.json({ ok: true });
      }
      const payload = {};
      if (typeof body.on === "boolean") payload.on = body.on;
      if (typeof body.bri === "number" && Number.isFinite(body.bri)) {
        payload.on = body.on !== false;
        payload.bri = pctToBri(body.bri <= 100 ? body.bri : briToPct(body.bri) ?? 100);
      }
      if (typeof body.hex === "string") {
        const xy = hexToXy(body.hex);
        if (xy) {
          payload.on = body.on !== false;
          payload.xy = xy;
        }
      }
      if (Object.keys(payload).length === 0) {
        return Response.json({ error: "nothing_to_set" }, { status: 400 });
      }
      const path = target2 === "group" ? `${base}/api/${key}/groups/${id}/action` : `${base}/api/${key}/lights/${id}/state`;
      const r = await hueFetch(path, { method: "PUT", body: JSON.stringify(payload) }, ac.signal);
      const err2 = hueError(r.json);
      if (err2) {
        const st = err2 === "auth_failed" ? 401 : 502;
        void logPluginApiFailure("hue", "set", err2);
        return Response.json({ error: err2 }, { status: st });
      }
      return Response.json({ ok: true });
    }
    const [groupsRes, lightsRes, scenesRes] = await Promise.all([
      hueFetch(`${base}/api/${key}/groups`, {}, ac.signal),
      hueFetch(`${base}/api/${key}/lights`, {}, ac.signal),
      hueFetch(`${base}/api/${key}/scenes`, {}, ac.signal)
    ]);
    const err = hueError(groupsRes.json) || hueError(lightsRes.json);
    if (err) {
      const st = err === "auth_failed" ? 401 : 502;
      void logPluginApiFailure("hue", "state", err);
      return Response.json(
        { error: err, detail: err === "auth_failed" ? "API-Key ung\xFCltig \u2014 Bridge neu koppeln." : "" },
        { status: st }
      );
    }
    return Response.json({
      groups: mapGroups(groupsRes.json),
      lights: mapLights(lightsRes.json),
      scenes: mapScenes(scenesRes.json)
    });
  } catch (e) {
    if (e instanceof UnsafeOutboundUrlError) {
      void logPluginApiFailure("hue", "request", `blocked_url:${e.message}`);
      return Response.json({ error: "blocked_url", detail: e.message }, { status: 400 });
    }
    if (e instanceof Error && e.name === "AbortError") {
      void logPluginApiFailure("hue", "request", "timeout");
      return Response.json({ error: "timeout" }, { status: 504 });
    }
    void logPluginApiFailure("hue", "request", "network_error", {
      message: e instanceof Error ? e.message : String(e)
    });
    return Response.json({ error: "network_error" }, { status: 502 });
  } finally {
    clearTimeout(t);
  }
}
async function handleHuePluginRequest(req, _path) {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  return handlePost(req);
}
function hueServerHandler(ctx) {
  return handleHuePluginRequest(ctx.request, ctx.path);
}
export {
  hueServerHandler as default,
  dynamic
};
