import { compareVersions, normalizeVersion } from "./semver"
import type { UpdateInfo } from "./types"

export const GITHUB_REPOSITORY = "readercyl/RedClipper"
const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPOSITORY}/releases/latest`
const LATEST_RELEASE_PAGE_URL = `https://github.com/${GITHUB_REPOSITORY}/releases/latest`

interface GitHubReleaseAsset {
  name: string
  browser_download_url: string
}

export interface GitHubReleasePayload {
  tag_name: string
  html_url: string
  body?: string
  assets: GitHubReleaseAsset[]
}

export function parseGitHubRelease(
  release: GitHubReleasePayload,
  currentVersion: string,
  repository = GITHUB_REPOSITORY
): UpdateInfo | undefined {
  let version: string
  try {
    version = normalizeVersion(release.tag_name)
  } catch {
    throw new Error("GitHub Release 版本号无效")
  }
  if (compareVersions(version, currentVersion) <= 0) return undefined

  const expectedZip = `RedClipper-v${version}.zip`
  const expectedSha = `${expectedZip}.sha256`
  const asset = (release.assets || []).find((item) => item.name === expectedZip)
  if (!asset) {
    throw new Error(`新版本 v${version} 缺少安装包 ${expectedZip}`)
  }
  const shaAsset = (release.assets || []).find((item) => item.name === expectedSha)

  return {
    version,
    downloadUrl: asset.browser_download_url,
    sha256Url:
      shaAsset?.browser_download_url ||
      `https://github.com/${repository}/releases/download/v${version}/${expectedSha}`,
    releaseUrl: release.html_url,
    notes: release.body
  }
}

export function parseGitHubReleasePageUrl(
  releaseUrl: string,
  currentVersion: string,
  repository = GITHUB_REPOSITORY
): UpdateInfo | undefined {
  const url = new URL(releaseUrl)
  const parts = url.pathname.split("/").filter(Boolean)
  const [owner, repo] = repository.split("/")
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    parts.length !== 5 ||
    parts[0] !== owner ||
    parts[1] !== repo ||
    parts[2] !== "releases" ||
    parts[3] !== "tag"
  ) {
    throw new Error("GitHub Release 页面地址无效")
  }

  let version: string
  try {
    version = normalizeVersion(parts[4])
  } catch {
    throw new Error("GitHub Release 版本号无效")
  }
  if (compareVersions(version, currentVersion) <= 0) return undefined

  const tag = `v${version}`
  return {
    version,
    downloadUrl: `https://github.com/${repository}/releases/download/${tag}/RedClipper-${tag}.zip`,
    sha256Url: `https://github.com/${repository}/releases/download/${tag}/RedClipper-${tag}.zip.sha256`,
    releaseUrl: `https://github.com/${repository}/releases/tag/${tag}`
  }
}

export async function checkGitHubUpdate(
  currentVersion: string,
  fetcher: typeof fetch = fetch,
  repository = GITHUB_REPOSITORY
): Promise<UpdateInfo | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)

  const apiUrl =
    repository === GITHUB_REPOSITORY
      ? LATEST_RELEASE_API_URL
      : `https://api.github.com/repos/${repository}/releases/latest`
  const pageUrl =
    repository === GITHUB_REPOSITORY
      ? LATEST_RELEASE_PAGE_URL
      : `https://github.com/${repository}/releases/latest`

  try {
    try {
      const apiRes = await fetcher(apiUrl, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal
      })
      if (apiRes.ok) {
        return parseGitHubRelease(
          (await apiRes.json()) as GitHubReleasePayload,
          currentVersion,
          repository
        )
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err
    }

    const pageRes = await fetcher(pageUrl, {
      headers: { Accept: "text/html" },
      signal: controller.signal
    })
    if (!pageRes.ok) throw new Error("无法连接 GitHub Releases 服务")

    const update = parseGitHubReleasePageUrl(pageRes.url, currentVersion, repository)
    if (!update) return undefined

    const headRes = await fetcher(update.downloadUrl, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal
    })
    if (!headRes.ok) {
      throw new Error(`新版本 v${update.version} 缺少可下载安装包`)
    }
    return update
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("检查更新超时，请稍后重试")
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}
