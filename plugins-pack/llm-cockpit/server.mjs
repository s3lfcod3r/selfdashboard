// plugins-pack/llm-cockpit/server.ts
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";

// plugins-pack/_shared/data-dir.ts
import { join } from "path";
function dataDir() {
  const raw = process.env.SELFDASHBOARD_DATA_DIR?.trim();
  if (raw) return raw;
  return join(process.cwd(), "data");
}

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

// plugins-pack/_shared/plugin-stale-cache.ts
async function snapshot(res) {
  const headers = [];
  res.headers.forEach((value, name) => {
    if (name !== "set-cookie" && name !== "content-length") headers.push([name, value]);
  });
  return { status: res.status, headers, body: await res.text() };
}
function toResponse(snap, cache, ageMs) {
  const headers = new Headers(snap.headers);
  headers.set("X-SD-Cache", cache);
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

// plugins-pack/llm-cockpit/server.ts
var PLUGIN_ID = "llm-cockpit";
var TIMEOUT_MS = 8e3;
var TEMPO_TIMEOUT_MS = 5e3;
var MAX_SERVERS = 8;
var WANTED = /* @__PURE__ */ new Set([
  "prompt_tokens_total",
  "prompt_seconds_total",
  "tokens_predicted_total",
  "tokens_predicted_seconds_total",
  "spec_decode_num_draft_tokens_total",
  "spec_decode_num_accepted_tokens_total",
  "requests_processing"
]);
var statusCache = createPluginStaleCache({ freshMs: 15e3, staleMs: 10 * 6e4, maxEntries: 8, label: `${PLUGIN_ID}/status` });
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}
function hostOf2(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
async function fetchJson(url, operation) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchWithSsrfGuard(url, { headers: { Accept: "application/json" }, signal: ctrl.signal });
    if (!res.ok) return json({ error: "upstream_status", status: res.status, host: hostOf2(url) }, 502);
    return json(await res.json());
  } catch (err) {
    if (err instanceof UnsafeOutboundUrlError) return json({ error: "unsafe_url", detail: err.message, host: hostOf2(url) }, 400);
    const message = err instanceof Error ? err.message : String(err);
    await logPluginApiFailure(PLUGIN_ID, operation, message, { host: hostOf2(url) });
    const timeout = ctrl.signal.aborted || /timeout|ETIMEDOUT/i.test(message);
    return json({ error: timeout ? "timeout" : "unreachable", host: hostOf2(url) }, 502);
  } finally {
    clearTimeout(timer);
  }
}
function parseMetrics(text) {
  const out = {};
  for (const line of text.split("\n")) {
    const m = /^llamacpp:([a-z_]+)\s+([-0-9.eE+]+)\s*$/.exec(line.trim());
    if (m && WANTED.has(m[1])) out[m[1]] = Number(m[2]);
  }
  return out;
}
function metricsUrl(base) {
  const trimmed = base.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  return `${trimmed}/metrics`;
}
async function readServer(s) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TEMPO_TIMEOUT_MS);
  try {
    const res = await fetchWithSsrfGuard(metricsUrl(s.url), { signal: ctrl.signal });
    if (res.status === 501) return { name: s.name, state: "no_metrics" };
    if (!res.ok) return { name: s.name, state: "error" };
    return { name: s.name, state: "ok", metrics: parseMetrics(await res.text()) };
  } catch (err) {
    if (err instanceof UnsafeOutboundUrlError) return { name: s.name, state: "error" };
    return { name: s.name, state: "off" };
  } finally {
    clearTimeout(timer);
  }
}
var standDatei = () => join2(dataDir(), "plugins", PLUGIN_ID, "letzter-stand.json");
var SCHREIB_PAUSE_MS = 1e4;
var stand = null;
var schreibTimer = null;
function ladeStand() {
  if (stand) return stand;
  try {
    const data = JSON.parse(readFileSync(standDatei(), "utf8"));
    stand = data && typeof data === "object" ? data : {};
  } catch {
    stand = {};
  }
  return stand;
}
function speichern() {
  schreibTimer = null;
  try {
    const file = standDatei();
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(ladeStand()), "utf8");
    renameSync(tmp, file);
  } catch (err) {
    void logPluginApiFailure(PLUGIN_ID, "save-last-state", err instanceof Error ? err.message : String(err));
  }
}
function merke(key, d) {
  ladeStand()[key] = { t: Date.now(), d };
  if (!schreibTimer) schreibTimer = setTimeout(speichern, SCHREIB_PAUSE_MS);
}
async function mitLetztemStand(key, res) {
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
  }
  if (res.ok && body && typeof body === "object") {
    merke(key, body);
    return json(body);
  }
  const alt = ladeStand()[key];
  if (res.ok || !alt || !alt.d || typeof alt.d !== "object") return new Response(text, { status: res.status, headers: res.headers });
  const fehler = body && typeof body === "object" ? body : { error: `HTTP ${res.status}` };
  return json({ ...alt.d, _offline: { ...fehler, stand: alt.t } });
}
var rate = (tokens, seconds) => tokens !== void 0 && seconds !== void 0 && seconds > 0 && tokens > 0 ? tokens / seconds : null;
var VERLAUF = 30;
var vorherMetrics = /* @__PURE__ */ new Map();
function tempoMerken(s, out) {
  const key = `tempo:${s.name}|${s.url}`;
  const m = out.metrics;
  if (out.state !== "ok" || !m) {
    vorherMetrics.delete(key);
    const alt2 = ladeStand()[key];
    return alt2 ? { ...out, letzte: { ...alt2.d, t: alt2.t } } : out;
  }
  const alt = ladeStand()[key]?.d;
  const vorher = vorherMetrics.get(key);
  vorherMetrics.set(key, m);
  let schreibt = alt?.schreibt ?? null;
  let verlauf = alt?.verlauf ?? [];
  if (vorher && m.tokens_predicted_total > vorher.tokens_predicted_total) {
    const neu = rate(m.tokens_predicted_total - vorher.tokens_predicted_total, m.tokens_predicted_seconds_total - vorher.tokens_predicted_seconds_total);
    if (neu !== null) {
      schreibt = neu;
      verlauf = [...verlauf, neu].slice(-VERLAUF);
    }
  }
  const draft = m.spec_decode_num_draft_tokens_total;
  const tempo = {
    schreibt,
    schnitt: rate(m.tokens_predicted_total, m.tokens_predicted_seconds_total),
    liest: rate(m.prompt_tokens_total, m.prompt_seconds_total),
    mtp: draft ? (m.spec_decode_num_accepted_tokens_total ?? 0) / draft : null,
    verlauf
  };
  if (tempo.schreibt !== null || tempo.schnitt !== null) merke(key, tempo);
  return out;
}
async function handle(request) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (body.kind === "tokens") {
    if (!url) return json({ error: "missing_url" }, 400);
    return mitLetztemStand(`tokens:${url}`, await fetchJson(url, "fetch-tokens"));
  }
  if (body.kind === "status") {
    if (!url) return json({ error: "missing_url" }, 400);
    return statusCache.respond(url, async () => mitLetztemStand(`status:${url}`, await fetchJson(url, "fetch-status")), {
      // Offline-Antworten nicht zwischenspeichern, sonst bleibt "offline" nach dem Hochfahren haengen.
      cacheable: (b) => !b.includes('"_offline"')
    });
  }
  if (body.kind === "tempo") {
    const servers = Array.isArray(body.servers) ? body.servers.filter((s) => !!s && typeof s.name === "string" && typeof s.url === "string" && s.url.trim() !== "").slice(0, MAX_SERVERS) : [];
    if (servers.length === 0) return json({ error: "missing_servers" }, 400);
    return json({ servers: await Promise.all(servers.map(async (s) => tempoMerken(s, await readServer(s)))) });
  }
  return json({ error: "unknown_kind" }, 400);
}
function llmCockpitServerHandler(ctx) {
  return handle(ctx.request);
}
export {
  llmCockpitServerHandler as default
};
