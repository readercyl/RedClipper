import { iconBookmarkPlus, iconCopy, iconFolder, iconSettings } from "../shared/icons"
import type { BridgeResponse, SaveClipResult, SummaryResponse } from "../shared/messages"
import { loadPreferences } from "../shared/prefs"
import { compareVersions } from "../shared/semver"
import type {
  AccountScopeChoice,
  LookupItemResult,
  NativeBridgeStatus,
  RecentClipItem,
  UpdateInfo
} from "../shared/types"

const el = <T extends HTMLElement>(sel: string): T => {
  const node = document.querySelector<T>(sel)
  if (!node) throw new Error(`Missing element: ${sel}`)
  return node
}

let activeTabId: number | undefined
let selectedScope: AccountScopeChoice = "auto"
let availableScopes: string[] = ["默认分组"]
let scopeManual = false
let hasExistingScope = false
let isLibraryActive = false

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

function renderScopeSegment(scopes: string[]): void {
  availableScopes = scopes.length ? scopes : ["默认分组"]
  const row = el("#scope-row")
  row.hidden = availableScopes.length <= 1
  const seg = el("#scope-seg")
  seg.innerHTML = [
    `<button type="button" data-scope="auto">自动</button>`,
    ...availableScopes.map((sc) => `<button type="button" data-scope="${escHtml(sc)}">${escHtml(sc)}</button>`)
  ].join("")
  seg.querySelectorAll<HTMLButtonElement>("button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.scope === selectedScope)
    btn.addEventListener("click", () => {
      scopeManual = true
      setSelectedScope((btn.dataset.scope || "auto") as AccountScopeChoice)
    })
  })
}

function setSelectedScope(scope: AccountScopeChoice): void {
  selectedScope = scope
  document.querySelectorAll<HTMLButtonElement>("#scope-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.scope === scope)
  })
}

function setSaveState(exists: boolean, accountScope?: string): void {
  const libBadge = el("#page-lib-badge")
  const saveBtn = el<HTMLButtonElement>("#btn-save")
  libBadge.hidden = false
  if (exists) {
    libBadge.className = "tag lib in"
    const showScope = accountScope && !(availableScopes.length <= 1 && accountScope === "默认分组")
    libBadge.textContent = showScope ? `已在库 · ${accountScope}` : "已在库"
    saveBtn.innerHTML = `${iconBookmarkPlus(14)}<span>更新对标</span>`
  } else {
    libBadge.className = "tag lib out"
    libBadge.textContent = "未入库"
    saveBtn.innerHTML = `${iconBookmarkPlus(14)}<span>入对标库</span>`
  }
}

function setStatus(msg: string, tone: "ok" | "err" | "" = ""): void {
  const s = el("#action-status")
  s.className = `status${tone ? ` ${tone}` : ""}`
  s.textContent = msg
}

function formatCompactPath(fullPath: string): string {
  const clean = String(fullPath || "").trim()
  if (!clean) return ""
  const parts = clean.split("/").filter(Boolean)
  if (parts.length <= 3) return clean
  return `…/${parts.slice(-2).join("/")}`
}

function renderRecent(items: RecentClipItem[]): void {
  const list = el("#recent-list")
  el("#recent-count").textContent = `${items.length} 条`
  if (!items.length) {
    list.innerHTML = '<div class="recent-empty">暂无记录，去小红书笔记或博主页点一次采集</div>'
    return
  }
  list.innerHTML = items
    .slice(0, 3)
    .map((item) => {
      const kindLbl = item.kind === "note" ? "笔记" : "博主"
      const title = escHtml(item.title)
      const sub = `${kindLbl} · ${escHtml(item.accountScope)}${item.subtitle ? ` · ${escHtml(item.subtitle)}` : ""}`
      return `
        <div class="recent-item">
          <div class="recent-main">
            <div class="recent-title" title="${title}">${title}</div>
            <div class="recent-meta">${sub}</div>
          </div>
          <span class="tag">${kindLbl}</span>
        </div>
      `
    })
    .join("")
}

async function init(): Promise<void> {
  const optBtn = el<HTMLButtonElement>("#open-options")
  optBtn.innerHTML = iconSettings(15)
  optBtn.addEventListener("click", () => {
    void chrome.runtime.openOptionsPage()
  })
  el("#go-update").addEventListener("click", () => {
    void chrome.runtime.openOptionsPage()
  })
  el("#btn-reload-ext").addEventListener("click", async () => {
    el<HTMLButtonElement>("#btn-reload-ext").disabled = true
    setStatus("正在重载扩展…")
    await chrome.runtime.sendMessage({ type: "RELOAD_EXTENSION" })
  })

  const prefs = await loadPreferences()
  renderScopeSegment(availableScopes)
  setSelectedScope(prefs.defaultScope)

  const adChk = el<HTMLInputElement>("#is-ad-sample")
  const brandInput = el<HTMLInputElement>("#brand-name")
  adChk.addEventListener("change", () => {
    brandInput.hidden = !adChk.checked
  })

  const saveBtn = el<HTMLButtonElement>("#btn-save")
  const copyBtn = el<HTMLButtonElement>("#btn-copy")
  const recentCard = el("#recent-card")
  saveBtn.innerHTML = `${iconBookmarkPlus(14)}<span>入对标库</span>`
  copyBtn.innerHTML = `${iconCopy(14)}<span>复制信息</span>`

  const [bridgeRes, recentRes, tabs] = await Promise.all([
    chrome.runtime.sendMessage({ type: "BRIDGE_STATUS" }) as Promise<BridgeResponse<NativeBridgeStatus>>,
    chrome.runtime.sendMessage({ type: "GET_RECENT_CLIPS" }) as Promise<
      BridgeResponse<{ recent: RecentClipItem[]; update: UpdateInfo | null }>
    >,
    chrome.tabs.query({ active: true, currentWindow: true })
  ])

  const pill = el("#bridge-pill")
  const footDir = el("#foot-dir")
  const bridgeConnected = Boolean(bridgeRes?.ok && bridgeRes.data.connected)
  const localTotal = bridgeRes?.ok
    ? (bridgeRes.data.standaloneNotesCount ?? (bridgeConnected ? 0 : bridgeRes.data.notesCount ?? 0)) +
      (bridgeRes.data.standaloneCreatorsCount ?? (bridgeConnected ? 0 : bridgeRes.data.creatorsCount ?? 0))
    : 0
  isLibraryActive = bridgeConnected || localTotal > 0

  if (bridgeRes?.ok && Array.isArray(bridgeRes.data.availableScopes) && bridgeRes.data.availableScopes.length) {
    renderScopeSegment(bridgeRes.data.availableScopes)
  }

  saveBtn.className = isLibraryActive ? "btn btn-primary" : "btn"
  copyBtn.className = isLibraryActive ? "btn" : "btn btn-primary"
  if (!isLibraryActive) {
    saveBtn.innerHTML = `${iconBookmarkPlus(14)}<span>暂存</span>`
    pill.textContent = "轻量可用"
    pill.className = "pill"
    footDir.innerHTML = `${iconCopy(12)} <span>点一下即可复制 · 设置可接 AI 或本地库</span>`
    el("#page-lib-badge").hidden = true
    el("#scope-row").hidden = true
    el("#ad-row").hidden = true
  } else if (bridgeConnected && bridgeRes?.ok) {
    const modeLabel = bridgeRes.data.mode === "workbench" ? "已连工作台" : "已连本地库"
    pill.textContent = modeLabel
    pill.className = "pill ok"
    const dirPath = bridgeRes.data.config?.data_dir || ""
    const shortDir = formatCompactPath(dirPath)
    footDir.title = dirPath
    footDir.innerHTML = `${iconFolder(12)} <span>保存目录：${escHtml(shortDir)}</span>`
    const cfgScope = bridgeRes.data.config?.default_scope
    if (cfgScope && !scopeManual && !hasExistingScope) {
      setSelectedScope(cfgScope)
    }
    const manifestVer = chrome.runtime.getManifest().version
    if (bridgeRes.data.diskVersion && compareVersions(bridgeRes.data.diskVersion, manifestVer) > 0) {
      el("#disk-reload-banner").hidden = false
      el("#disk-reload-text").textContent = `磁盘已升级至 v${bridgeRes.data.diskVersion}，需重载生效`
    }
  } else {
    pill.textContent = `已存 ${localTotal} 条`
    pill.className = "pill ok"
    footDir.innerHTML = `${iconFolder(12)} <span>浏览器本地暂存（已存 ${localTotal} 条）· 设置可导出</span>`
  }

  const recentItems = recentRes?.ok
    ? recentRes.data.recent || []
    : bridgeRes?.ok && Array.isArray(bridgeRes.data.recent)
      ? bridgeRes.data.recent
      : []
  recentCard.hidden = recentItems.length === 0
  if (recentItems.length > 0) renderRecent(recentItems)
  if (recentRes?.ok && recentRes.data.update) {
    el("#update-banner").hidden = false
    el("#update-text").textContent = `发现新版本 v${recentRes.data.update.version}`
  }

  const tab = tabs[0]
  activeTabId = tab?.id
  const tabUrl = tab?.url || ""
  const isXhs = /^https:\/\/(www\.)?(xiaohongshu|rednote)\.com\//.test(tabUrl)
  if (!activeTabId || !isXhs) {
    el("#page-kind-tag").textContent = "非小红书页"
    el("#page-title").textContent = "当前标签页不是小红书"
    el("#page-sub").textContent = "打开任意小红书笔记详情或博主主页即可一键复制。"
    return
  }

  try {
    const summaryRes = (await chrome.tabs.sendMessage(activeTabId, {
      type: "GET_PAGE_SUMMARY"
    })) as SummaryResponse
    if (!summaryRes?.ok) {
      throw new Error(summaryRes?.error || "页面脚本尚未就绪，请刷新小红书页面")
    }
    const s = summaryRes.summary
    if (s.kind === "unsupported") {
      el("#page-kind-tag").textContent = "小红书页面"
      el("#page-title").textContent = "请进入具体笔记或博主主页"
      el("#page-sub").textContent = s.subtitle
      return
    }
    el("#page-kind-tag").textContent = s.kind === "note" ? "笔记详情" : "博主主页"
    el("#page-kind-tag").className = "tag xhs"
    el("#page-id-text").textContent = s.id
    el("#page-title").textContent = s.title || (s.kind === "note" ? "小红书笔记" : "小红书博主")
    el("#page-sub").textContent = s.ready ? s.subtitle : s.error || "可尝试点击提取"
    el("#collect-controls").hidden = false
    el("#ad-row").hidden = !isLibraryActive || s.kind !== "note"
    if (s.kind === "creator") {
      copyBtn.innerHTML = `${iconCopy(14)}<span>复制博主信息</span>`
    } else {
      copyBtn.innerHTML = `${iconCopy(14)}<span>复制笔记信息</span>`
    }

    if (isLibraryActive) {
      const lookupRes = (await chrome.runtime.sendMessage({
        type: "LOOKUP_ITEM",
        kind: s.kind,
        id: s.id,
        url: s.url || tabUrl
      })) as BridgeResponse<LookupItemResult>
      if (lookupRes?.ok && lookupRes.data) {
        setSaveState(lookupRes.data.exists, lookupRes.data.accountScope)
        if (lookupRes.data.exists) {
          const scope = lookupRes.data.accountScope
          if (!scopeManual && scope && availableScopes.includes(scope)) {
            hasExistingScope = true
            setSelectedScope(scope)
          }
          if (s.kind === "note") {
            adChk.checked = Boolean(lookupRes.data.isAdSample)
            brandInput.value = lookupRes.data.brandName || ""
            brandInput.hidden = !adChk.checked
          }
        }
      }
    }
  } catch (err) {
    el("#page-kind-tag").textContent = "需刷新"
    el("#page-title").textContent = "请先刷新当前小红书标签页"
    el("#page-sub").textContent = err instanceof Error ? err.message : "页面尚未注入采集脚本"
    return
  }

  saveBtn.addEventListener("click", async () => {
    if (!activeTabId) return
    saveBtn.disabled = true
    copyBtn.disabled = true
    setStatus("正在提取并写入本地对标库…")
    try {
      const sendScope = !scopeManual && hasExistingScope ? "auto" : selectedScope
      const res = (await chrome.tabs.sendMessage(activeTabId, {
        type: "COLLECT_AND_SAVE",
        accountScope: sendScope,
        isAdSample: adChk.checked,
        brandName: brandInput.value.trim()
      })) as BridgeResponse<SaveClipResult>
      if (!res?.ok) throw new Error(res?.error || "入库失败")
      const verb = res.data.action === "added" ? (res.data.storage === "browser" ? "已暂存" : "已新增入库") : "已更新"
      setSaveState(true, res.data.accountScope)
      const locNote = res.data.storage === "browser" ? "浏览器本地" : res.data.accountScope
      setStatus(`${verb}（${locNote}）`, "ok")
      const nextRecent = res.data.recent || []
      recentCard.hidden = nextRecent.length === 0
      renderRecent(nextRecent)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "入库失败", "err")
    } finally {
      saveBtn.disabled = false
      copyBtn.disabled = false
    }
  })

  copyBtn.addEventListener("click", async () => {
    if (!activeTabId) return
    saveBtn.disabled = true
    copyBtn.disabled = true
    setStatus("正在复制全部字段…")
    try {
      const res = (await chrome.tabs.sendMessage(activeTabId, {
        type: "COLLECT_AND_COPY"
      })) as BridgeResponse<{ label: string }>
      if (!res?.ok) throw new Error(res?.error || "复制失败")
      setStatus(`已复制到剪贴板：${res.data.label}`, "ok")
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "复制失败", "err")
    } finally {
      saveBtn.disabled = false
      copyBtn.disabled = false
    }
  })
}

void init()
