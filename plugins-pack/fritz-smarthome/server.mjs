// plugins-pack/fritz-smarthome/server.ts
import crypto from "crypto";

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

// plugins-pack/fritz-smarthome/server.ts
var dynamic = "force-dynamic";
var FETCH_TIMEOUT_MS = 15e3;
function str(v) {
  return typeof v === "string" ? v.trim() : v != null ? String(v).trim() : "";
}
function normalizeBase(raw) {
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
function pick(xml, re) {
  const m = re.exec(xml);
  return m ? m[1].trim() : "";
}
function numOr(v, d = null) {
  if (v === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function calcResponse(challenge, password) {
  if (challenge.startsWith("2$")) {
    const p = challenge.split("$");
    const iter1 = parseInt(p[1], 10);
    const salt1 = Buffer.from(p[2], "hex");
    const iter2 = parseInt(p[3], 10);
    const salt2Hex = p[4];
    const salt2 = Buffer.from(salt2Hex, "hex");
    const hash1 = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt1, iter1, 32, "sha256");
    const hash2 = crypto.pbkdf2Sync(hash1, salt2, iter2, 32, "sha256");
    return `${salt2Hex}$${hash2.toString("hex")}`;
  }
  const md5 = crypto.createHash("md5").update(Buffer.from(`${challenge}-${password}`, "utf16le")).digest("hex");
  return `${challenge}-${md5}`;
}
async function getText(url, signal) {
  const res = await fetchWithSsrfGuard(url, { method: "GET", cache: "no-store", signal });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}
async function login(base, username, password, signal) {
  const r1 = await getText(`${base}/login_sid.lua?version=2`, signal);
  const challenge = pick(r1.text, /<Challenge>(.*?)<\/Challenge>/);
  const sid0 = pick(r1.text, /<SID>(.*?)<\/SID>/);
  if (!challenge) return null;
  if (sid0 && sid0 !== "0000000000000000") return sid0;
  const response = calcResponse(challenge, password);
  const url2 = `${base}/login_sid.lua?version=2&username=${encodeURIComponent(username)}&response=${encodeURIComponent(response)}`;
  const r2 = await getText(url2, signal);
  const sid = pick(r2.text, /<SID>(.*?)<\/SID>/);
  if (!sid || sid === "0000000000000000") return null;
  return sid;
}
async function logout(base, sid, signal) {
  try {
    await getText(`${base}/login_sid.lua?version=2&logout=1&sid=${sid}`, signal);
  } catch {
  }
}
function aha(base, sid, cmd, extra = "") {
  return `${base}/webservices/homeautoswitch.lua?switchcmd=${cmd}&sid=${sid}${extra}`;
}
function parseDevices(xml) {
  const out = [];
  const re = /<device\s+([^>]*?)>([\s\S]*?)<\/device>/g;
  let m;
  while (m = re.exec(xml)) {
    const attrs = m[1];
    const body = m[2];
    const ain = pick(attrs, /identifier="([^"]*)"/);
    if (!ain) continue;
    const name = pick(body, /<name>([\s\S]*?)<\/name>/) || ain;
    const present = pick(body, /<present>(.*?)<\/present>/) === "1";
    const hasHkr = /<hkr>/.test(body);
    const hasSwitch = /<switch>/.test(body);
    const hasAlert = /<alert>/.test(body);
    const hasTemp = /<temperature>/.test(body);
    const hasHum = /<humidity>/.test(body);
    const dev = { ain, name, kind: "other", present };
    if (hasTemp) {
      const c = numOr(pick(body, /<temperature>[\s\S]*?<celsius>(.*?)<\/celsius>/));
      dev.temperature = c != null ? Math.round(c) / 10 : null;
    }
    if (hasHum) {
      dev.humidity = numOr(pick(body, /<humidity>[\s\S]*?<rel_humidity>(.*?)<\/rel_humidity>/));
    }
    if (hasHkr) {
      dev.kind = "thermostat";
      const tist = numOr(pick(body, /<hkr>[\s\S]*?<tist>(.*?)<\/tist>/));
      const tsoll = numOr(pick(body, /<hkr>[\s\S]*?<tsoll>(.*?)<\/tsoll>/));
      dev.tist = tist != null ? tist / 2 : dev.temperature ?? null;
      dev.tsoll = tsoll != null ? tsoll : null;
      dev.windowOpen = pick(body, /<windowopenactiv>(.*?)<\/windowopenactiv>/) === "1";
      dev.batteryLow = pick(body, /<batterylow>(.*?)<\/batterylow>/) === "1";
      dev.battery = numOr(pick(body, /<battery>(.*?)<\/battery>/));
    } else if (hasSwitch) {
      dev.kind = "switch";
      dev.on = pick(body, /<switch>[\s\S]*?<state>(.*?)<\/state>/) === "1";
      const p = numOr(pick(body, /<powermeter>[\s\S]*?<power>(.*?)<\/power>/));
      dev.power = p != null ? Math.round(p) / 1e3 : null;
      dev.energy = numOr(pick(body, /<powermeter>[\s\S]*?<energy>(.*?)<\/energy>/));
    } else if (hasAlert) {
      dev.kind = "contact";
      dev.open = pick(body, /<alert>[\s\S]*?<state>(.*?)<\/state>/) === "1";
    } else if (hasTemp || hasHum) {
      dev.kind = "sensor";
    }
    out.push(dev);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function tempToParam(tempC) {
  return Math.max(16, Math.min(56, Math.round(tempC * 2)));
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
  const username = str(body.username);
  const password = openSealedSecret(str(body.password));
  if (!password) {
    return Response.json({ error: "missing_credentials", detail: "FRITZ!Box-Passwort eintragen." }, { status: 400 });
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  let sid = null;
  try {
    sid = await login(base, username, password, ac.signal);
    if (!sid) {
      void logPluginApiFailure("fritz-smarthome", "auth", "auth_failed");
      return Response.json(
        { error: "auth_failed", detail: "Login abgelehnt \u2014 Benutzer/Passwort pr\xFCfen (FRITZ!Box-Benutzer mit Smart-Home-Recht)." },
        { status: 401 }
      );
    }
    if (body.action === "set") {
      const ain = str(body.ain);
      if (!ain) return Response.json({ error: "invalid_target" }, { status: 400 });
      const a = encodeURIComponent(ain);
      let url;
      if (body.kind === "thermostat") {
        let param;
        if (body.off === true) {
          param = 253;
        } else {
          const tc = Number(body.tempC);
          if (!Number.isFinite(tc)) return Response.json({ error: "invalid_target" }, { status: 400 });
          param = tempToParam(tc);
        }
        url = aha(base, sid, "sethkrtsoll", `&ain=${a}&param=${param}`);
      } else {
        url = aha(base, sid, body.on ? "setswitchon" : "setswitchoff", `&ain=${a}`);
      }
      const r2 = await getText(url, ac.signal);
      if (!r2.ok) {
        void logPluginApiFailure("fritz-smarthome", "set", `http_${r2.status}`);
        return Response.json({ error: "set_failed" }, { status: 502 });
      }
      return Response.json({ ok: true });
    }
    const r = await getText(aha(base, sid, "getdevicelistinfos"), ac.signal);
    if (!r.ok) {
      void logPluginApiFailure("fritz-smarthome", "state", `http_${r.status}`);
      return Response.json({ error: "upstream_error", detail: `FRITZ!Box antwortete mit HTTP ${r.status}.` }, { status: 502 });
    }
    return Response.json({ devices: parseDevices(r.text) });
  } catch (e) {
    if (e instanceof UnsafeOutboundUrlError) {
      void logPluginApiFailure("fritz-smarthome", "request", `blocked_url:${e.message}`);
      return Response.json({ error: "blocked_url", detail: e.message }, { status: 400 });
    }
    if (e instanceof Error && e.name === "AbortError") {
      void logPluginApiFailure("fritz-smarthome", "request", "timeout");
      return Response.json({ error: "timeout" }, { status: 504 });
    }
    void logPluginApiFailure("fritz-smarthome", "request", "network_error", {
      message: e instanceof Error ? e.message : String(e)
    });
    return Response.json({ error: "network_error" }, { status: 502 });
  } finally {
    if (sid) await logout(base, sid, ac.signal);
    clearTimeout(t);
  }
}
async function handleFritzSmartHomeRequest(req, _path) {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  return handlePost(req);
}
function fritzSmartHomeServerHandler(ctx) {
  return handleFritzSmartHomeRequest(ctx.request, ctx.path);
}
export {
  fritzSmartHomeServerHandler as default,
  dynamic
};
