const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function normalizeVersion(raw: string): string {
  const trimmed = String(raw || "").trim()
  const match = SEMVER_RE.exec(trimmed)
  if (!match) {
    throw new Error(`版本号格式无效: ${raw}`)
  }
  return `${match[1]}.${match[2]}.${match[3]}`
}

export function compareVersions(a: string, b: string): number {
  const pa = normalizeVersion(a).split(".").map(Number)
  const pb = normalizeVersion(b).split(".").map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return 1
    if (pa[i] < pb[i]) return -1
  }
  return 0
}
