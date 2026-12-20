import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

function deriveExtensionIdFromPemBase64(keyBase64: string): string {
  const der = Buffer.from(keyBase64, "base64")
  const hex = createHash("sha256").update(der).digest("hex").slice(0, 32)
  return Array.from(hex)
    .map((ch) => String.fromCharCode("a".charCodeAt(0) + parseInt(ch, 16)))
    .join("")
}

describe("package output verification", () => {
  it("packages extension dist, host scripts, sha256, and matching pinned ID", () => {
    const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string }
    const zipPath = resolve(`artifacts/RedClipper-v${pkg.version}.zip`)
    const shaPath = resolve(`artifacts/RedClipper-v${pkg.version}.zip.sha256`)

    expect(existsSync(zipPath)).toBe(true)
    expect(existsSync(shaPath)).toBe(true)

    const actualSha = createHash("sha256").update(readFileSync(zipPath)).digest("hex")
    const recordedSha = readFileSync(shaPath, "utf8").trim().split(/\s+/)[0]
    expect(actualSha).toBe(recordedSha)

    const manifest = JSON.parse(readFileSync(resolve("dist/manifest.json"), "utf8")) as {
      version: string
      key: string
    }
    expect(manifest.version).toBe(pkg.version)
    expect(deriveExtensionIdFromPemBase64(manifest.key)).toBe("pnhifbanpjfjnjmcfhlkhihnbdgconcg")

    const listOutput = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" })
    const entries = listOutput.trim().split("\n")
    expect(entries).toContain("manifest.json")
    expect(entries).toContain("background/index.js")
    expect(entries).toContain("injected/main-bridge.js")
    expect(entries).toContain("content/index.js")
    expect(entries).toContain("popup/index.html")
    expect(entries).toContain("options/index.html")
    expect(entries).toContain("host/redclipper.py")
    expect(entries).toContain("host/install.sh")
    expect(entries).toContain("host/install.ps1")
    expect(entries).toContain("host/SKILL.md")
    expect(entries.some((e) => e.endsWith(".DS_Store"))).toBe(false)
  })
})
