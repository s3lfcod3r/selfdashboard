/**
 * fetch für Plugin-Server, die Dienste mit selbstsignierten Zertifikaten
 * ansprechen müssen (Proxmox, TrueNAS, UniFi, OPNsense, …):
 * - SSRF-Check (DNS-aufgelöst) vor jedem Request
 * - optional `insecureTls` über einen pro-Request https.Agent
 *   (KEIN globales NODE_TLS_REJECT_UNAUTHORIZED)
 * - node-fetch statt global fetch, damit der Agent greift
 */
import http from 'node:http'
import https from 'node:https'
import nodeFetch from 'node-fetch'
import { assertSafeOutboundUrlResolved, ssrfGuardedLookup } from './ssrf'
import { assertUpstreamHostUp, noteUpstreamError, noteUpstreamOk } from './upstream-health'

export type CheckedResponse = {
  ok: boolean
  status: number
  headers: {
    get(name: string): string | null
    raw(): Record<string, string[]>
  }
  text(): Promise<string>
}

export type CheckedInit = {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  /** Weiterleitungen werden nie automatisch verfolgt (SSRF): 'manual' (Standard) oder 'error'. */
  redirect?: 'manual' | 'error'
}

export async function fetchChecked(
  url: string,
  init: CheckedInit = {},
  opts: { insecureTls?: boolean } = {},
): Promise<CheckedResponse> {
  assertUpstreamHostUp(url)
  await assertSafeOutboundUrlResolved(url)
  const isHttps = url.toLowerCase().startsWith('https:')
  // Eigener Agent pro Request: die DNS-Auflösung beim echten Verbindungsaufbau läuft
  // über ssrfGuardedLookup (DNS-Rebinding-Schutz), TLS-Prüfung optional aus.
  const agentOpts = { lookup: ssrfGuardedLookup as never }
  const agent = isHttps
    ? new https.Agent({ ...agentOpts, ...(opts.insecureTls === true ? { rejectUnauthorized: false } : {}) })
    : new http.Agent(agentOpts)
  let res: unknown
  try {
    res = await nodeFetch(url, {
      ...init,
      redirect: init.redirect === 'error' ? 'error' : 'manual',
      agent,
    } as Record<string, unknown>)
  } catch (e) {
    noteUpstreamError(url, e)
    throw e
  }
  noteUpstreamOk(url)
  return res as CheckedResponse
}

/** Bequemer JSON-Wrapper: parst defensiv, liefert Text für Fehlerdetails mit. */
export async function fetchCheckedJson(
  url: string,
  init: CheckedInit = {},
  opts: { insecureTls?: boolean } = {},
): Promise<{ ok: boolean; status: number; json: unknown; text: string; res: CheckedResponse }> {
  const res = await fetchChecked(url, init, opts)
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { ok: res.ok, status: res.status, json, text, res }
}
