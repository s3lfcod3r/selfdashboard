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

// plugins-pack/uptime-kuma/server.ts
var FETCH_TIMEOUT_MS = 12e3;
function isObject(v) {
  return v != null && typeof v === "object" && !Array.isArray(v);
}
function str(v) {
  return typeof v === "string" ? v.trim() : v != null ? String(v).trim() : "";
}
function normalizeBase(raw) {
  const s = raw.trim();
  if (!s) throw new Error("missing_url");
  const withProto = /^https?:\/\//i.test(s) ? s : `http://${s}`;
  const u = new URL(withProto);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("invalid_protocol");
  u.username = "";
  u.password = "";
  u.hash = "";
  let out = u.toString().replace(/\/+$/, "");
  if (out.endsWith("/dashboard")) out = out.slice(0, -"/dashboard".length);
  return out.replace(/\/+$/, "");
}
function normalizeSlug(raw) {
  const slug = str(raw).replace(/^\/+|\/+$/g, "");
  if (!slug) throw new Error("missing_slug");
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) throw new Error("invalid_slug");
  return slug;
}
function normalizeStatusText(raw) {
  const s = raw.trim().toLowerCase();
  if (s === "down" || s === "pending" || s === "maintenance") return s;
  return "up";
}
function heartbeatStatus(code) {
  switch (code) {
    case 0:
      return "down";
    case 2:
      return "pending";
    case 3:
      return "maintenance";
    default:
      return "up";
  }
}
function statusRank(status) {
  switch (status) {
    case "down":
      return 0;
    case "pending":
      return 1;
    case "maintenance":
      return 2;
    default:
      return 3;
  }
}
function looksLikeHtml(text) {
  const t = text.trimStart().toLowerCase();
  return t.startsWith("<!doctype") || t.startsWith("<html");
}
function parseJson(text) {
  if (!text || looksLikeHtml(text)) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function latestHeartbeatStatus(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const last = list[list.length - 1];
  if (!isObject(last)) return null;
  const code = typeof last.status === "number" && Number.isFinite(last.status) ? last.status : 1;
  return heartbeatStatus(code);
}
function buildPayload(slug, pageJson, heartbeatJson) {
  if (!isObject(pageJson) || !Array.isArray(pageJson.publicGroupList)) return null;
  const heartbeatList = heartbeatJson && isObject(heartbeatJson) && isObject(heartbeatJson.heartbeatList) ? heartbeatJson.heartbeatList : null;
  const monitors = [];
  const counts = { up: 0, down: 0, pending: 0, maintenance: 0, total: 0 };
  for (const group of pageJson.publicGroupList) {
    if (!isObject(group) || !Array.isArray(group.monitorList)) continue;
    const groupName = str(group.name) || "\u2014";
    for (const m of group.monitorList) {
      if (!isObject(m)) continue;
      const name = str(m.name);
      if (!name) continue;
      const id = typeof m.id === "number" && Number.isFinite(m.id) ? m.id : monitors.length + 1;
      const fromSummary = str(m.status);
      const fromHeartbeat = heartbeatList && m.id != null ? latestHeartbeatStatus(heartbeatList[String(m.id)]) : null;
      const status = fromSummary ? normalizeStatusText(fromSummary) : fromHeartbeat ?? "pending";
      counts[status] += 1;
      counts.total += 1;
      monitors.push({
        id,
        name,
        group: groupName,
        type: str(m.type) || "http",
        status
      });
    }
  }
  monitors.sort((a, b) => statusRank(a.status) - statusRank(b.status) || a.name.localeCompare(b.name));
  return { slug, monitors, counts };
}
async function fetchUpstream(url, signal) {
  const res = await fetchWithSsrfGuard(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, json: parseJson(text), text };
}
function invalidResponseDetail(page, slug) {
  if (page.json && isObject(page.json) && !Array.isArray(page.json.publicGroupList)) {
    return "Antwort ohne publicGroupList \u2014 Slug oder Status-Page pr\xFCfen.";
  }
  if (looksLikeHtml(page.text)) {
    return `Kein JSON von /api/status-page/${slug} \u2014 URL/Port pr\xFCfen.`;
  }
  if (!page.json) {
    return `Ung\xFCltiges JSON (HTTP ${page.status}) von /api/status-page/${slug}.`;
  }
  return "Status-Page ohne Monitore oder unbekanntes Format.";
}
async function handleUptimeKumaPluginRequest(req, _path) {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  return handleUptimeKumaPost(req);
}
async function handleUptimeKumaPost(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  let base;
  let slug;
  try {
    base = normalizeBase(String(body.url ?? process.env.UPTIME_KUMA_URL ?? ""));
    slug = normalizeSlug(String(body.slug ?? process.env.UPTIME_KUMA_STATUS_SLUG ?? ""));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "invalid_request";
    return Response.json({ error: msg }, { status: 400 });
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const pageUrl = `${base}/api/status-page/${encodeURIComponent(slug)}`;
    const heartbeatUrl = `${base}/api/status-page/heartbeat/${encodeURIComponent(slug)}`;
    const page = await fetchUpstream(pageUrl, ac.signal);
    if (!page.ok) {
      const detail = page.json && isObject(page.json) && typeof page.json.msg === "string" ? page.json.msg : page.text.slice(0, 200);
      const error = page.status === 404 ? "status_page_not_found" : "uptime_kuma_error";
      void logPluginApiFailure("uptime-kuma", "upstream", error, { upstreamStatus: page.status, detail });
      return Response.json({ error, detail }, { status: page.status === 404 ? 404 : 502 });
    }
    const heartbeat = await fetchUpstream(heartbeatUrl, ac.signal);
    const payload = buildPayload(slug, page.json, heartbeat.ok ? heartbeat.json : null);
    if (!payload) {
      const detail = invalidResponseDetail(page, slug);
      void logPluginApiFailure("uptime-kuma", "upstream", "invalid_response", { detail });
      return Response.json({ error: "invalid_response", detail }, { status: 502 });
    }
    return Response.json(payload);
  } catch (e) {
    if (e instanceof UnsafeOutboundUrlError) {
      void logPluginApiFailure("uptime-kuma", "request", `blocked_url:${e.message}`);
      return Response.json({ error: "blocked_url", detail: e.message }, { status: 400 });
    }
    if (e instanceof Error && e.name === "AbortError") {
      void logPluginApiFailure("uptime-kuma", "request", "timeout");
      return Response.json({ error: "timeout" }, { status: 504 });
    }
    void logPluginApiFailure("uptime-kuma", "request", "network_error", {
      message: e instanceof Error ? e.message : String(e)
    });
    return Response.json({ error: "network_error" }, { status: 502 });
  } finally {
    clearTimeout(t);
  }
}
function uptimeKumaServerHandler(ctx) {
  return handleUptimeKumaPluginRequest(ctx.request, ctx.path);
}
export {
  uptimeKumaServerHandler as default
};
