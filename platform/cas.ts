import { createPublicKey, verify } from "node:crypto"

export type Cas = {
  type: "cas"
  authorizeUrl: string
  validateUrl: string
  logoutUrl: string
  publicKeyUrl: string
  issuer: string
  audience: string
  subjectField: string
}

// Both login and validation must carry the exact same service, including the
// single-use browser state. A ticket issued for a different flow cannot bind here.
export function service(origin: string, path: string, state: string) {
  return origin + path + "?state=" + state
}

async function read(url: URL) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) })
  if (!response.ok || !response.body) throw Error()
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    if ((size += chunk.byteLength) > 131072) throw Error()
    chunks.push(chunk)
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)).trim()
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error()
  return value as Record<string, unknown>
}

function principal(value: unknown) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 512 ||
    value.trim() !== value ||
    /[\x00-\x1f\x7f]/.test(value)
  )
    throw Error()
  return value
}

export async function validateTicket(cfg: Cas, callback: string, ticket: string) {
  if (!/^[!-~]{1,4096}$/.test(ticket)) throw Error()
  const url = new URL(cfg.validateUrl)
  url.search = new URLSearchParams({ service: callback, ticket }).toString()
  const text = await read(url)
  if (text.startsWith("{")) {
    const result = record(record(JSON.parse(text)).serviceResponse)
    if ("authenticationFailure" in result) throw Error()
    return principal(record(result.authenticationSuccess).user)
  }

  // Accept the standard CAS namespace with any prefix or the default namespace.
  // Bun returns arrays for duplicate children, rejected by record and principal.
  if (/<!DOCTYPE/i.test(text)) throw Error()
  const xml = Bun.XML.parse(text)
  const root = Object.keys(xml)[0]
  const match = /^(?:([A-Za-z_][\w.-]*):)?serviceResponse$/.exec(root)
  if (!match) throw Error()
  const prefix = match[1] ? match[1] + ":" : ""
  const ns = match[1] ? "@xmlns:" + match[1] : "@xmlns"
  const result = record(xml[root])
  if (result[ns] !== "http://www.yale.edu/tp/cas" || prefix + "authenticationFailure" in result) throw Error()
  const success = record(result[prefix + "authenticationSuccess"])
  if (ns in success && success[ns] !== result[ns]) throw Error()
  return principal(success[prefix + "user"])
}

function decode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw Error()
  const bytes = Buffer.from(value, "base64url")
  if (bytes.toString("base64url") !== value) throw Error()
  return bytes
}

async function publicKey(cfg: Cas) {
  const source = await read(new URL(cfg.publicKeyUrl))
  const raw = source.startsWith("{") ? record(JSON.parse(source)).publicKey : source
  if (typeof raw !== "string" || raw.length > 16384) throw Error()
  const key = raw.startsWith("-----BEGIN PUBLIC KEY-----")
    ? createPublicKey(raw)
    : createPublicKey({ format: "der", type: "spki", key: Buffer.from(raw, "base64") })
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw Error()
  return key
}

// A separate opt-in contract for a trusted mobile issuer. A JWT from a URL,
// a provider chosen by a token header, or an ordinary bearer token is never accepted.
export async function validateMobile(cfg: Cas, nonce: string, jwt: string) {
  if (!cfg.publicKeyUrl || !cfg.issuer || !cfg.audience || jwt.length > 16384) throw Error()
  const parts = jwt.split(".")
  if (parts.length !== 3) throw Error()
  const [header, body, signature] = parts
  const utf8 = new TextDecoder("utf-8", { fatal: true })
  const jose = record(JSON.parse(utf8.decode(decode(header))))
  if (jose.alg !== "RS256" || Object.keys(jose).some((name) => !["alg", "typ", "kid"].includes(name))) throw Error()
  const payload = decode(body)
  const sig = decode(signature)
  if (!verify("RSA-SHA256", Buffer.from(header + "." + body), await publicKey(cfg), sig)) throw Error()
  const claims = record(JSON.parse(utf8.decode(payload)))
  const now = Math.floor(Date.now() / 1000)
  const { iat, nbf, exp } = claims
  if (
    claims.iss !== cfg.issuer ||
    claims.aud !== cfg.audience ||
    claims.nonce !== nonce ||
    typeof iat !== "number" ||
    !Number.isSafeInteger(iat) ||
    iat > now ||
    typeof exp !== "number" ||
    !Number.isSafeInteger(exp) ||
    exp <= now ||
    exp - iat > 300 ||
    (nbf !== undefined && (typeof nbf !== "number" || !Number.isSafeInteger(nbf) || nbf > now))
  )
    throw Error()
  return principal(claims[cfg.subjectField])
}
