/** Pure TypeScript XHS web request signer supporting window.mnsv2 and legacy _webmsxyw. */

const XHS_B64_ALPHABET = "ZmserbBoHQtNP+wOcza/LpngG8yJq42KWYj0DSfdikx3VT16IlUAFM97hECvuRX5"
const STD_B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

function rightRotate(x: number, c: number): number {
  return (x << c) | (x >>> (32 - c))
}

function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
]

const MD5_K = (() => {
  const k = new Uint32Array(64)
  for (let i = 0; i < 64; i += 1) {
    k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
  }
  return k
})()

export function md5Hex(input: string): string {
  const bytes = utf8Bytes(input)
  const bitLen = bytes.length * 8
  const padLen = ((56 - ((bytes.length + 1) % 64)) + 64) % 64
  const total = new Uint8Array(bytes.length + 1 + padLen + 8)
  total.set(bytes, 0)
  total[bytes.length] = 0x80
  const view = new DataView(total.buffer)
  view.setUint32(total.length - 8, bitLen >>> 0, true)
  view.setUint32(total.length - 4, Math.floor(bitLen / 0x100000000), true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const M = new Uint32Array(16)
  for (let offset = 0; offset < total.length; offset += 64) {
    for (let j = 0; j < 16; j += 1) {
      M[j] = view.getUint32(offset + j * 4, true)
    }
    let A = a0
    let B = b0
    let C = c0
    let D = d0
    for (let i = 0; i < 64; i += 1) {
      let F = 0
      let g = 0
      if (i < 16) {
        F = (B & C) | (~B & D)
        g = i
      } else if (i < 32) {
        F = (D & B) | (~D & C)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        F = B ^ C ^ D
        g = (3 * i + 5) % 16
      } else {
        F = C ^ (B | ~D)
        g = (7 * i) % 16
      }
      const dTemp = D
      D = C
      C = B
      const sum = (A + F + MD5_K[i] + M[g]) >>> 0
      B = (B + rightRotate(sum, MD5_S[i])) >>> 0
      A = dTemp
    }
    a0 = (a0 + A) >>> 0
    b0 = (b0 + B) >>> 0
    c0 = (c0 + C) >>> 0
    d0 = (d0 + D) >>> 0
  }

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, a0, true)
  outView.setUint32(4, b0, true)
  outView.setUint32(8, c0, true)
  outView.setUint32(12, d0, true)
  return Array.from(out)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

export function encodeXhsBase64(text: string): string {
  const bytes = utf8Bytes(text)
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  const std = btoa(bin)
  let out = ""
  for (const ch of std) {
    if (ch === "=") {
      out += "="
      continue
    }
    const idx = STD_B64_ALPHABET.indexOf(ch)
    out += idx >= 0 ? XHS_B64_ALPHABET[idx] : ch
  }
  return out
}

const crcTable = (() => {
  const poly = 3988292384
  const tbl = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? ((c >>> 1) ^ poly) >>> 0 : c >>> 1
    }
    tbl[i] = c >>> 0
  }
  return tbl
})()

function crc32Like(input: string): number {
  let c = -1
  for (let i = 0; i < input.length; i += 1) {
    c = tblLookup(c, input.charCodeAt(i))
  }
  return (-1 ^ c ^ 3988292384) | 0
}

function tblLookup(acc: number, chCode: number): number {
  return crcTable[(255 & acc) ^ chCode] ^ (acc >>> 8)
}

function getCookie(name: string): string {
  try {
    const parts = document.cookie.split(";")
    for (const part of parts) {
      const trimmed = part.trim()
      if (trimmed.startsWith(`${name}=`)) return trimmed.slice(name.length + 1)
    }
  } catch {
    // ignore
  }
  return ""
}

function randomHex(len: number): string {
  const bytesNeeded = Math.ceil(len / 2)
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buf = new Uint8Array(bytesNeeded)
    crypto.getRandomValues(buf)
    let out = ""
    for (const b of buf) out += b.toString(16).padStart(2, "0")
    return out.slice(0, len)
  }
  const chars = "abcdef0123456789"
  let out = ""
  for (let i = 0; i < len; i += 1) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

let xraySeq = Math.floor(Math.random() * 8388608)
function nextXrayTraceId(): string {
  xraySeq = (xraySeq + 1) & 0x7fffff
  const hi = ((BigInt(Date.now()) << 23n) | BigInt(xraySeq)).toString(16).padStart(16, "0")
  return `${hi}${randomHex(16)}`
}

function buildXsCommon(): string {
  const ua = (navigator.userAgent || "").toLowerCase()
  const osName = ua.includes("macintosh")
    ? "Mac OS"
    : ua.includes("windows")
      ? "Windows"
      : ua.includes("linux")
        ? "Linux"
        : "PC"
  const s0 = osName === "Windows" ? 0 : osName === "Mac OS" ? 3 : osName === "Linux" ? 4 : 5
  let b1 = ""
  let b1b1 = "1"
  try {
    b1 = localStorage.getItem("b1") || ""
    b1b1 = localStorage.getItem("b1b1") || "1"
  } catch {
    // ignore
  }
  const payload = {
    s0,
    s1: "",
    x0: b1b1,
    x1: "4.2.6",
    x2: osName,
    x3: "xhs-pc-web",
    x4: "4.83.1",
    x5: getCookie("a1") || null,
    x6: "",
    x7: "",
    x8: b1,
    x9: crc32Like(b1),
    x10: 0,
    x11: "normal"
  }
  return encodeXhsBase64(JSON.stringify(payload))
}

export function buildSignedXhsHeaders(
  apiPathWithQuery: string,
  bodyObj?: Record<string, unknown>,
  winObj?: Record<string, unknown>
): Record<string, string> | null {
  const win = winObj || (typeof window !== "undefined" ? (window as unknown as Record<string, unknown>) : {})
  const bodyStr = bodyObj ? JSON.stringify(bodyObj) : ""

  let xs = ""
  let xt = String(Date.now())

  if (typeof win.mnsv2 === "function") {
    const signInput = `${apiPathWithQuery}${bodyStr}`
    const fullHash = md5Hex(signInput)
    const pathHash = md5Hex(apiPathWithQuery)
    const x3 = (win.mnsv2 as (a: string, b: string, c: string) => string)(signInput, fullHash, pathHash)
    if (!x3) return null
    const envelope = {
      x0: "4.3.3",
      x1: "xhs-pc-web",
      x2: String(win.xsecplatform || "PC"),
      x3,
      x4: bodyObj ? "object" : ""
    }
    xs = `XYS_${encodeXhsBase64(JSON.stringify(envelope))}`
  } else if (typeof win._webmsxyw === "function") {
    const signed = (win._webmsxyw as (url: string, data?: unknown) => Record<string, unknown>)(
      apiPathWithQuery,
      bodyObj
    )
    if (!signed || !signed["X-s"] || !signed["X-t"]) return null
    xs = String(signed["X-s"])
    xt = String(signed["X-t"])
  } else {
    return null
  }

  return {
    "x-s": xs,
    "x-t": xt,
    "x-b3-traceid": randomHex(16),
    "x-xray-traceid": nextXrayTraceId(),
    "x-s-common": buildXsCommon(),
    "Content-Type": "application/json;charset=UTF-8"
  }
}
