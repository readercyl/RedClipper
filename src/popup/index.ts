import { iconBookmarkPlus, iconCopy, iconFolder, iconSettings } from "../shared/icons"
import type { BridgeResponse, SaveClipResult, SummaryResponse } from "../shared/messages"
import { loadPreferences } from "../shared/prefs"
import type {
  AccountScopeChoice,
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

function setStatus(msg: string, tone: "ok" | "err" | "" = ""): void {
  const s = el("#action-status")
  s.className = `status${tone ? ` ${tone}` : ""}`
  s.textContent = msg
}

function renderRecent(items: RecentClipItem[]): void {
  const list = el("#recent-list")
  el("#recent-count").textContent = `${items.length} 条`
  if (!items.length) {
    list.innerHTML = '<div class="recent-empty">暂无记录，去小红书笔记或博主页点一次采集</div>'
    return
  }
  list.innerHTML = items
    .slice(0, 5)
    .map((item) => {
      const kindLbl = item.kind === "note" ? "笔记" : "博主"
      const title = item.title.replace(/</g, "&lt;")
      const sub = `${kindLbl} · ${item.accountScope}${item.subtitle ? ` · ${item.subtitle.replace(/</g, "&lt;")}` : ""}`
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

  const prefs = await loadPreferences()
  selectedScope = prefs.defaultScope
  document.querySelectorAll<HTMLButtonElement>("#scope-seg button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.scope === selectedScope)
    btn.addEventListener("click", () => {
      selectedScope = btn.dataset.scope as AccountScopeChoice
      document.querySelectorAll<HTMLButtonElement>("#scope-seg button").forEach((b) => {
        b.classList.toggle("active", b === btn)
      })
    })
  })

  const adChk = el<HTMLInputElement>("#is-ad-sample")
  const brandInput = el<HTMLInputElement>("#brand-name")
  adChk.addEventListener("change", () => {
    brandInput.hidden = !adChk.checked
  })

  const saveBtn = el<HTMLButtonElement>("#btn-save")
  const copyBtn = el<HTMLButtonElement>("#btn-copy")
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
  if (bridgeRes?.ok && bridgeRes.data.connected) {
    const modeLabel = bridgeRes.data.mode === "workbench" ? "已连工作台" : "已连目录"
    pill.textContent = modeLabel
    pill.className = "pill ok"
    const dirPath = bridgeRes.data.config?.data_dir || ""
    footDir.innerHTML = `${iconFolder(12)} <span>保存目录：${dirPath.replace(/</g, "&lt;")}</span>`
  } else {
    pill.textContent = "未连本机"
    pill.className = "pill warn"
    footDir.textContent = "未连本机桥接，请点右上角设置按指引注册"
  }

  if (recentRes?.ok) {
    renderRecent(recentRes.data.recent || [])
    if (recentRes.data.update) {
      el("#update-banner").hidden = false
      el("#update-text").textContent = `发现新版本 v${recentRes.data.update.version}`
    }
  }

  const tab = tabs[0]
  activeTabId = tab?.id
  const tabUrl = tab?.url || ""
  const isXhs = /^https:\/\/(www\.)?(xiaohongshu|rednote)\.com\//.test(tabUrl)
  if (!activeTabId || !isXhs) {
    el("#page-kind-tag").textContent = "非小红书页"
    el("#page-title").textContent = "当前标签页不是小红书"
    el("#page-sub").textContent = "打开任意小红书笔记详情或博主主页即可一键采集。"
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
    el("#page-sub").textContent = s.ready ? s.subtitle : s.error || "可尝试点击采集"
    el("#collect-controls").hidden = false
    el("#ad-row").hidden = s.kind !== "note"
    if (s.kind === "creator") {
      copyBtn.innerHTML = `${iconCopy(14)}<span>复制博主信息</span>`
    } else {
      copyBtn.innerHTML = `${iconCopy(14)}<span>复制笔记信息</span>`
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
      const res = (await chrome.tabs.sendMessage(activeTabId, {
        type: "COLLECT_AND_SAVE",
        accountScope: selectedScope,
        isAdSample: adChk.checked,
        brandName: brandInput.value.trim()
      })) as BridgeResponse<SaveClipResult>
      if (!res?.ok) throw new Error(res?.error || "入库失败")
      const verb = res.data.action === "added" ? "已新增入库" : "已更新入库"
      setStatus(`${verb}（${res.data.accountScope}）`, "ok")
      renderRecent(res.data.recent || [])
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
