import { describe, expect, it, vi } from "vitest"
import {
  checkGitHubUpdate,
  parseGitHubRelease,
  parseGitHubReleasePageUrl
} from "../src/shared/updater"

function release(tag = "v0.2.0") {
  return {
    tag_name: tag,
    html_url: `https://github.com/readercyl/RedClipper/releases/tag/${tag}`,
    assets: [
      {
        name: `RedClipper-${tag}.zip`,
        browser_download_url: `https://downloads.example/${tag}.zip`
      },
      {
        name: `RedClipper-${tag}.zip.sha256`,
        browser_download_url: `https://downloads.example/${tag}.zip.sha256`
      }
    ]
  }
}

function responseWithUrl(url: string, status = 200): Response {
  const response = new Response("", { status })
  Object.defineProperty(response, "url", { value: url })
  return response
}

describe("GitHub updater", () => {
  it("detects newer release with ZIP and sha256 assets", () => {
    expect(parseGitHubRelease(release(), "0.1.0")).toEqual({
      version: "0.2.0",
      downloadUrl: "https://downloads.example/v0.2.0.zip",
      sha256Url: "https://downloads.example/v0.2.0.zip.sha256",
      releaseUrl: "https://github.com/readercyl/RedClipper/releases/tag/v0.2.0",
      notes: undefined
    })
  })

  it("returns undefined when current version is up to date", () => {
    expect(parseGitHubRelease(release("v0.1.0"), "0.1.0")).toBeUndefined()
  })

  it("rejects malformed tags or missing ZIP asset", () => {
    expect(() => parseGitHubRelease(release("nightly"), "0.1.0")).toThrow("版本号")
    expect(() => parseGitHubRelease({ ...release(), assets: [] }, "0.1.0")).toThrow("安装包")
  })

  it("falls back to release HTML redirect when API returns 403", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 403 }))
      .mockResolvedValueOnce(
        responseWithUrl("https://github.com/readercyl/RedClipper/releases/tag/v0.2.0")
      )
      .mockResolvedValueOnce(new Response("", { status: 200 }))

    const res = await checkGitHubUpdate("0.1.0", fetcher)
    expect(res?.version).toBe("0.2.0")
    expect(res?.downloadUrl).toBe(
      "https://github.com/readercyl/RedClipper/releases/download/v0.2.0/RedClipper-v0.2.0.zip"
    )
  })

  it("validates release redirect URL", () => {
    expect(() =>
      parseGitHubReleasePageUrl("https://evil.example/readercyl/RedClipper/releases/tag/v0.2.0", "0.1.0")
    ).toThrow("GitHub")
  })
})
