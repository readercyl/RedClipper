import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const packageJson = JSON.parse(await readFile("package.json", "utf8"))
const version = packageJson.version
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
  throw new Error("打包版本必须是三段式版本号")
}

execFileSync("npm", ["run", "build"], { stdio: "inherit" })
await mkdir("artifacts", { recursive: true })

const archiveName = `RedClipper-v${version}.zip`
const archive = resolve(`artifacts/${archiveName}`)
const shaFile = resolve(`artifacts/${archiveName}.sha256`)
await rm(archive, { force: true })
await rm(shaFile, { force: true })

execFileSync("zip", ["-q", "-r", archive, ".", "-x", "*/.DS_Store", ".DS_Store", "*/__pycache__/*"], {
  cwd: "dist",
  stdio: "inherit"
})

const zipBytes = await readFile(archive)
const sha256 = createHash("sha256").update(zipBytes).digest("hex")
await writeFile(shaFile, `${sha256}  ${archiveName}\n`, "utf8")

console.log(archive)
console.log(shaFile)
