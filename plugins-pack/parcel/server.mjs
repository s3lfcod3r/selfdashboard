// plugins-pack/_shared/log.ts
async function logPluginApiFailure(pluginId, operation, message, detail) {
  const extra = detail ? ` ${JSON.stringify(detail).slice(0, 500)}` : "";
  console.error(`[SelfDashboard][${pluginId}] ${operation}: ${message}${extra}`);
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

// plugins-pack/parcel/server.ts
var dynamic = "force-dynamic";
var DHL_URL = "https://www.dhl.de/int-verfolgen/data/search";
var HERMES_URL = "https://api.my-deliveries.de/tnt/parcelservice/parceldetails";
var FETCH_TIMEOUT_MS = 12e3;
var CACHE_TTL_MS = 10 * 60 * 1e3;
var NEG_CACHE_TTL_MS = 3 * 60 * 1e3;
var CACHE_MAX = 256;
var MIN_NUMBER_LEN = 6;
var MAX_NUMBER_LEN = 40;
var BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json, text/javascript, */*; q=0.01",
  "Accept-Language": "de-DE,de;q=0.9"
};
var cache = createPluginServerCache({ ttlMs: CACHE_TTL_MS, maxEntries: CACHE_MAX });
var negCache = createPluginServerCache({ ttlMs: NEG_CACHE_TTL_MS, maxEntries: CACHE_MAX });
var KNOWN_CARRIERS = ["dhl", "hermes", "dpd", "ups", "amazon"];
var AUTO_ORDER = ["dhl", "hermes", "dpd", "amazon"];
function isObj(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function asArray(v) {
  return Array.isArray(v) ? v : [];
}
function str(v) {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}
function sanitizeNumber(raw) {
  const stripped = raw.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9]+$/.test(stripped)) return null;
  if (stripped.length < MIN_NUMBER_LEN || stripped.length > MAX_NUMBER_LEN) return null;
  return stripped;
}
var DELIVERED_HINTS = [
  "zugestellt",
  "ausgeliefert",
  "abgeholt",
  "delivered",
  "picked up",
  "pick-up was successful"
];
var PROBLEM_HINTS = [
  "nicht zugestellt",
  "nicht angetroffen",
  "konnte nicht",
  "r\xFCcksendung",
  "retoure",
  "verz\xF6ger",
  "fehlgeschlagen",
  "problem",
  "filiale abgeholt werden",
  "abholung",
  "not delivered",
  "failed",
  "returned"
];
function matchesAny(text, hints) {
  const lower = text.toLowerCase();
  return hints.some((h) => lower.includes(h));
}
function deriveState(statusText, deliveredFlag) {
  if (deliveredFlag === true || matchesAny(statusText, DELIVERED_HINTS)) return "delivered";
  if (matchesAny(statusText, PROBLEM_HINTS)) return "problem";
  if (statusText) return "transit";
  return "unknown";
}
function lastOf(arr) {
  return arr.length > 0 ? arr[arr.length - 1] : void 0;
}
function emptyResult(carrier, number) {
  return { carrier, number, found: false, state: "unknown", status: "", events: [] };
}
async function fetchCarrier(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchWithSsrfGuard(url, {
      method: "GET",
      headers: BROWSER_HEADERS,
      cache: "no-store",
      signal: ac.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}
function parseDhl(number, json) {
  if (!isObj(json)) return emptyResult("dhl", number);
  const sendungen = asArray(json.sendungen).filter(isObj);
  if (sendungen.length === 0) return emptyResult("dhl", number);
  const active = sendungen.filter((s) => {
    const info = isObj(s.sendungsinfo) ? s.sendungsinfo : {};
    return str(info.sendungsliste).toUpperCase() !== "ARCHIVIERT";
  });
  const pool = active.length > 0 ? active : sendungen;
  const match = pool.find((s) => str(s.id) === number) ?? pool[0];
  const details = isObj(match.sendungsdetails) ? match.sendungsdetails : {};
  const verlauf = isObj(details.sendungsverlauf) ? details.sendungsverlauf : {};
  const events = asArray(verlauf.events).filter(isObj).map((e) => ({ date: str(e.datum), text: str(e.status), location: str(e.ort) || void 0 })).filter((e) => e.text || e.date);
  const kurz = str(verlauf.kurzStatus);
  const last = lastOf(events);
  const statusText = kurz || last?.text || "";
  const fortschritt = Number(verlauf.fortschritt);
  const maxRaw = Number(verlauf.maximalFortschritt);
  const maxFortschritt = Number.isFinite(maxRaw) && maxRaw > 0 ? maxRaw : 5;
  const progress = Number.isFinite(fortschritt) && maxFortschritt > 0 ? Math.max(0, Math.min(1, fortschritt / maxFortschritt)) : void 0;
  const deliveredFlag = Number.isFinite(fortschritt) ? fortschritt >= maxFortschritt : void 0;
  const zustellung = isObj(details.zustellung) ? details.zustellung : {};
  const eta = str(zustellung.zustellzeitfenster) || str(zustellung.zustelldatum) || void 0;
  if (events.length === 0 && !kurz) return emptyResult("dhl", number);
  return {
    carrier: "dhl",
    number,
    found: true,
    state: deriveState(statusText, deliveredFlag),
    status: statusText,
    progress,
    eta,
    lastEvent: last,
    events
  };
}
async function trackDhl(number) {
  const url = `${DHL_URL}?${new URLSearchParams({
    piececode: number,
    noRedirect: "true",
    language: "de",
    cid: "app"
  }).toString()}`;
  const { status, json } = await fetchCarrier(url);
  if (status >= 500) throw new Error(`dhl_http_${status}`);
  return parseDhl(number, json);
}
function pickHistoryArray(root, statusObj) {
  const candidates = [
    statusObj.statusList,
    statusObj.history,
    statusObj.events,
    root.statusList,
    root.parcelHistory,
    root.history,
    root.events
  ];
  for (const c of candidates) {
    const arr = asArray(c);
    if (arr.length > 0) return arr;
  }
  return [];
}
function parseHermesEvent(raw) {
  if (!isObj(raw)) return null;
  const textObj = isObj(raw.text) ? raw.text : {};
  const text = str(raw.longText) || str(textObj.longText) || str(raw.statusText) || str(raw.description) || str(raw.status);
  const date = str(raw.dateTime) || str(raw.timestamp) || str(raw.date) || str(raw.eventDate);
  const location = str(raw.location) || str(raw.city) || str(raw.place) || void 0;
  if (!text && !date) return null;
  return { date, text, location };
}
function parseHermes(number, json) {
  if (!isObj(json)) return emptyResult("hermes", number);
  const statusObj = isObj(json.status) ? json.status : null;
  if (!statusObj) return emptyResult("hermes", number);
  const textObj = isObj(statusObj.text) ? statusObj.text : {};
  const statusText = str(textObj.longText) || str(textObj.shortText) || str(statusObj.parcelStatus);
  if (!statusText) return emptyResult("hermes", number);
  const forecast = isObj(json.forecast) ? json.forecast : {};
  const eta = str(forecast.deliveryDate) || void 0;
  const events = pickHistoryArray(json, statusObj).map(parseHermesEvent).filter((e) => e !== null);
  const last = lastOf(events);
  return {
    carrier: "hermes",
    number,
    found: true,
    state: deriveState(statusText),
    status: statusText,
    eta,
    lastEvent: last ?? { date: "", text: statusText },
    events: events.length > 0 ? events : [{ date: "", text: statusText }]
  };
}
async function trackHermes(number) {
  const url = `${HERMES_URL}/${encodeURIComponent(number)}`;
  const { status, json } = await fetchCarrier(url);
  if (status === 404) return emptyResult("hermes", number);
  if (status >= 500) throw new Error(`hermes_http_${status}`);
  return parseHermes(number, json);
}
var DPD_ENTRY_URL = "https://my.dpd.de/redirect.aspx?action=12&parcelno=";
var DPD_PAGE_HOST = "https://my.dpd.de/";
var DPD_MILESTONES = [
  "labStatusStart",
  "labStatusOnTheRoad",
  "labStatusDeliveryDepot",
  "labStatusCarLoad",
  "labStatusDelivered"
];
var DPD_HTML_HEADERS = {
  "User-Agent": BROWSER_HEADERS["User-Agent"],
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "de-DE,de;q=0.9"
};
function collectCookies(res, jar) {
  const h = res.headers;
  const lines = typeof h.getSetCookie === "function" ? h.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const line of lines) {
    const m = line.match(/^\s*([^=;]+)=([^;]*)/);
    if (m) jar.set(m[1].trim(), m[2]);
  }
}
function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
async function fetchDpdPage(number, signal) {
  const jar = /* @__PURE__ */ new Map();
  let url = `${DPD_ENTRY_URL}${encodeURIComponent(number)}`;
  let referer = DPD_PAGE_HOST;
  for (let hop = 0; hop < 6; hop++) {
    await assertSafeOutboundUrlResolved(url);
    const res = await fetch(url, {
      method: "GET",
      headers: {
        ...DPD_HTML_HEADERS,
        Referer: referer,
        ...jar.size ? { Cookie: cookieHeader(jar) } : {}
      },
      redirect: "manual",
      cache: "no-store",
      signal
    });
    collectCookies(res, jar);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return "";
      referer = url;
      url = new URL(loc, url).href;
      continue;
    }
    if (res.status !== 200) throw new Error(`dpd_http_${res.status}`);
    return res.text();
  }
  throw new Error("dpd_too_many_redirects");
}
function dpdSpanText(html, idTail) {
  const m = html.match(new RegExp(`id="[^"]*${idTail}"[^>]*>([\\s\\S]*?)</span>`, "i"));
  if (!m) return "";
  return m[1].replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
}
function parseDpdPage(number, html) {
  const reached = [];
  for (const id of DPD_MILESTONES) {
    const label = dpdSpanText(html, id);
    const date = dpdSpanText(html, `${id}Date`);
    if (label && date) reached.push({ date, text: label });
  }
  if (reached.length === 0) return emptyResult("dpd", number);
  const last = lastOf(reached);
  const delivered = Boolean(dpdSpanText(html, "labStatusDeliveredDate"));
  const statusText = last?.text || "";
  return {
    carrier: "dpd",
    number,
    found: true,
    state: deriveState(statusText, delivered),
    status: statusText,
    progress: Math.max(0, Math.min(1, reached.length / DPD_MILESTONES.length)),
    lastEvent: last,
    events: reached
  };
}
async function trackDpd(number) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const html = await fetchDpdPage(number, ac.signal);
    return parseDpdPage(number, html);
  } finally {
    clearTimeout(timer);
  }
}
var AMAZON_TRACK_URL = "https://track.amazon.com/api/tracker";
var AMAZON_STATUS_DE = {
  Delivered: "Zugestellt",
  DeliveryAttempted: "Zustellung versucht",
  OutForDelivery: "In Zustellung",
  Shipped: "Versandt",
  Shipping: "Unterwegs",
  InTransit: "Unterwegs",
  Arrived: "Im Verteilzentrum",
  Delayed: "Verz\xF6gert",
  AvailableForPickup: "Zur Abholung bereit",
  OrderReceived: "Bestellung erfasst",
  PackageReceived: "Im Verteilzentrum",
  Returning: "R\xFCcksendung",
  Undeliverable: "Nicht zustellbar"
};
function amazonLabel(code) {
  if (!code) return "";
  if (AMAZON_STATUS_DE[code]) return AMAZON_STATUS_DE[code];
  return code.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}
function parseMaybeJson(v) {
  if (isObj(v) || Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) {
    try {
      return JSON.parse(v);
    } catch {
      return {};
    }
  }
  return {};
}
function parseAmazon(number, json) {
  if (!isObj(json)) return emptyResult("amazon", number);
  const pt = parseMaybeJson(json.progressTracker);
  const ptObj = isObj(pt) ? pt : {};
  if (asArray(ptObj.errors).length > 0) return emptyResult("amazon", number);
  const summary = isObj(ptObj.summary) ? ptObj.summary : {};
  const rawStatus = summary.status;
  const statusCode = typeof rawStatus === "string" ? rawStatus : isObj(rawStatus) ? str(rawStatus.status) || str(rawStatus.statusCode) || str(rawStatus.code) : "";
  const eta = str(ptObj.expectedDeliveryDate) || void 0;
  const eh = parseMaybeJson(json.eventHistory);
  const events = asArray(eh).filter(isObj).map((e) => {
    const loc = isObj(e.location) ? e.location : {};
    const location = str(loc.city) || str(loc.state) || str(loc.country) || str(loc.shortName) || void 0;
    const code = str(e.eventCode) || str(e.statusCode) || str(e.status);
    const text = str(e.statusSummary) || str(e.shortStatus) || amazonLabel(code);
    const date = str(e.eventTime) || str(e.eventDate) || str(e.timeStamp) || str(e.date);
    return { date, text, location };
  }).filter((e) => e.text || e.date);
  const statusText = amazonLabel(statusCode) || events[0]?.text || "";
  if (!statusText && events.length === 0) return emptyResult("amazon", number);
  const delivered = /^delivered$/i.test(statusCode) || void 0;
  return {
    carrier: "amazon",
    number,
    found: true,
    state: deriveState(statusText, delivered),
    status: statusText,
    eta,
    lastEvent: events[0],
    events
  };
}
async function trackAmazon(number) {
  const url = `${AMAZON_TRACK_URL}/${encodeURIComponent(number)}`;
  const { status, json } = await fetchCarrier(url);
  if (status >= 500) throw new Error(`amazon_http_${status}`);
  return parseAmazon(number, json);
}
function trackOne(carrier, number) {
  switch (carrier) {
    case "dhl":
      return trackDhl(number);
    case "hermes":
      return trackHermes(number);
    case "dpd":
      return trackDpd(number);
    case "ups":
      return Promise.resolve(emptyResult("ups", number));
    case "amazon":
      return trackAmazon(number);
  }
}
async function trackAuto(number) {
  let lastResult = null;
  let lastError = null;
  for (const carrier of AUTO_ORDER) {
    try {
      const result = await trackOne(carrier, number);
      if (result.found) return result;
      lastResult = result;
    } catch (e) {
      lastError = e;
    }
  }
  if (!lastResult && lastError) {
    throw lastError instanceof Error ? lastError : new Error("all_carriers_failed");
  }
  return lastResult ?? emptyResult("dhl", number);
}
async function track(carrier, number) {
  const key = `${carrier}:${number}`;
  const cached = cache.get(key) ?? negCache.get(key);
  if (cached) return cached;
  const result = carrier === "auto" ? await trackAuto(number) : await trackOne(carrier, number);
  if (result.found) cache.set(key, result);
  else negCache.set(key, result);
  return result;
}
function isSupportedCarrier(c) {
  return c === "auto" || KNOWN_CARRIERS.includes(c);
}
async function handleParcelRequest(req, path) {
  if (req.method !== "GET") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
  const action = path[0]?.trim() || new URL(req.url).searchParams.get("action") || "track";
  if (action !== "track") {
    return Response.json({ error: "invalid_action" }, { status: 400 });
  }
  const sp = new URL(req.url).searchParams;
  const carrier = (sp.get("carrier") || "auto").trim().toLowerCase();
  const number = sanitizeNumber(sp.get("number") || "");
  if (carrier === "gls") {
    return Response.json(
      {
        error: "gls_unsupported",
        hint: "GLS hat seine kostenlose Sendungsverfolgung 2024/25 abgeschaltet (Login/API-Key erforderlich)."
      },
      { status: 400 }
    );
  }
  if (!isSupportedCarrier(carrier)) {
    return Response.json({ error: "unsupported_carrier" }, { status: 400 });
  }
  if (!number) {
    return Response.json({ error: "invalid_number" }, { status: 400 });
  }
  try {
    const result = await track(carrier, number);
    return Response.json(result);
  } catch (e) {
    if (e instanceof UnsafeOutboundUrlError) {
      void logPluginApiFailure("parcel", `track:${carrier}`, `blocked_url:${e.message}`);
      return Response.json({ error: "blocked_url" }, { status: 400 });
    }
    const aborted = e instanceof Error && e.name === "AbortError";
    const msg = e instanceof Error ? e.message : String(e);
    void logPluginApiFailure("parcel", `track:${carrier}`, aborted ? "timeout" : msg);
    if (carrier === "dpd" && !aborted) {
      return Response.json(
        {
          error: "dpd_blocked",
          carrier,
          hint: "DPD-Status gerade nicht abrufbar. Bitte direkt bei DPD verfolgen."
        },
        { status: 502 }
      );
    }
    return Response.json(
      {
        error: aborted ? "timeout" : "fetch_failed",
        carrier,
        hint: "Server braucht ausgehenden HTTPS-Zugriff auf die Carrier (dhl.de, my-deliveries.de, dpd.de)."
      },
      { status: aborted ? 504 : 502 }
    );
  }
}
function parcelServerHandler(ctx) {
  return handleParcelRequest(ctx.request, ctx.path);
}
export {
  parcelServerHandler as default,
  dynamic,
  handleParcelRequest
};
