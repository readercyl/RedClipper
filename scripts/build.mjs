import { chmod, cp, mkdir, readFile, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { build } from "esbuild"

const packageJson = JSON.parse(await readFile("package.json", "utf8"))
const manifest = JSON.parse(await readFile("static/manifest.json", "utf8"))
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

if (!versionPattern.test(packageJson.version) || packageJson.version !== manifest.version) {
  throw new Error("package.json 与 manifest.json 必须使用相同的三段式版本号")
}

await rm("dist", { force: true, recursive: true })
await mkdir("dist", { recursive: true })

await build({
  bundle: true,
  entryNames: "[dir]/[name]",
  entryPoints: [
    "src/background/index.ts",
    "src/injected/main-bridge.ts",
    "src/content/index.ts",
    "src/popup/index.ts",
    "src/options/index.ts"
  ],
  format: "iife",
  outdir: "dist",
  target: "chrome116"
})

await cp("static", "dist", { recursive: true })
await cp("src/popup/index.html", "dist/popup/index.html")
await cp("src/popup/styles.css", "dist/popup/styles.css")
await cp("src/options/index.html", "dist/options/index.html")
await cp("src/options/styles.css", "dist/options/styles.css")

if (existsSync("cli/redclipper.py")) {
  await mkdir("dist/host", { recursive: true })
  await cp("cli/redclipper.py", "dist/host/redclipper.py")
  await chmod("dist/host/redclipper.py", 0o755)
}
if (existsSync("scripts/install.sh")) {
  await mkdir("dist/host", { recursive: true })
  await cp("scripts/install.sh", "dist/host/install.sh")
  await chmod("dist/host/install.sh", 0o755)
}
if (existsSync("scripts/install.ps1")) {
  await mkdir("dist/host", { recursive: true })
  await cp("scripts/install.ps1", "dist/host/install.ps1")
}
if (existsSync("skill/SKILL.md")) {
  await mkdir("dist/host", { recursive: true })
  await cp("skill/SKILL.md", "dist/host/SKILL.md")
}
