import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  AGENT_SKILL_MARKDOWN,
  buildAgentPrompt,
  buildInstallCommand
} from "../src/shared/agent-prompts"

describe("public agent prompts and skill markdown", () => {
  it("keeps embedded AGENT_SKILL_MARKDOWN synchronized with skill/SKILL.md", () => {
    const fileMd = readFileSync(resolve("skill/SKILL.md"), "utf8").trim()
    expect(AGENT_SKILL_MARKDOWN.trim()).toBe(fileMd)
    expect(fileMd).not.toMatch(/青城|chenyilin|自媒体工作台/)
  })

  it("builds dynamic library, setup, and clipboard prompts without private hardcodes", () => {
    const libPrompt = buildAgentPrompt("library", {
      connected: true,
      mode: "folder",
      dataDir: "/tmp/MyClips",
      rawDir: "/tmp/MyClips/raw",
      installDir: "/tmp/RedClipperExt",
      scopes: ["主号", "副号"],
      githubRepo: "readercyl/RedClipper"
    })
    expect(libPrompt).toContain("/tmp/MyClips/cases.json")
    expect(libPrompt).toContain("/tmp/MyClips/creators.json")
    expect(libPrompt).toContain("/tmp/MyClips/redclipper.db")
    expect(libPrompt).toContain("redclipper sql")
    expect(libPrompt).toContain("/tmp/MyClips/raw/")
    expect(libPrompt).toContain("主号 / 副号")
    expect(libPrompt).toContain("redclipper skill")
    expect(libPrompt).not.toMatch(/青城|chenyilin/)

    const setupPrompt = buildAgentPrompt("setup", {
      connected: false,
      installDir: "/Users/demo/ext",
      dataDir: "/Users/demo/Bench",
      scopes: ["默认分组"],
      githubRepo: "example/RedClipper"
    })
    expect(setupPrompt).toContain('bash "/Users/demo/ext/host/install.sh"')
    expect(setupPrompt).toContain("install-from-release.sh")
    expect(setupPrompt).toContain("example/RedClipper")
    expect(setupPrompt).toContain("/Users/demo/ext/host/SKILL.md")

    const clipPrompt = buildAgentPrompt("clipboard", {
      connected: false,
      scopes: ["默认分组"]
    })
    expect(clipPrompt).toContain("笔记共 20 项字段")
    expect(clipPrompt).toContain("博主共 13 项字段")
    expect(clipPrompt).toContain("分享量")
    expect(clipPrompt).toContain("博主性别")

    expect(buildInstallCommand()).toBe('bash "<解压后的插件文件夹>/host/install.sh"')
  })
})
