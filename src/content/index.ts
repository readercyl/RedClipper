import { BLOGGER_COLUMNS, NOTE_COLUMNS, formatRecordForCopy } from "../shared/fields"
import {
  iconAlertCircle,
  iconBookmarkPlus,
  iconCheck,
  iconChevronDown,
  iconCopy,
  iconLoader,
  iconSettings
} from "../shared/icons"
import type { BridgeResponse, ContentRequest, SaveClipResult } from "../shared/messages"
import { loadPreferences } from "../shared/prefs"
import type {
  AccountScopeChoice,
  CopyFormat,
  LookupItemResult,
  NativeBridgeStatus,
  PageContextSummary,
  XhsBloggerRecord,
  XhsNoteRecord
} from "../shared/types"
import { normalizeXhsIdFromUrl, parseWebVtt } from "../shared/xhs-extract"

const CHANNEL = "REDCLIPPER_BRIDGE_V1"
const HOST_ATTR = "data-redclipper-bar"

interface PendingBridgeCall {
  resolve: (data: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const pendingCalls = new Map<string, PendingBridgeCall>()

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return
  const msg = event.data as Record<string, unknown> | null
  if (!msg || msg.channel !== CHANNEL || msg.direction !== "to-isolated") return
  const requestId = String(msg.requestId || "")
  const pending = pendingCalls.get(requestId)
  if (!pending) return
  clearTimeout(pending.timer)
  pendingCalls.delete(requestId)
  if (msg.ok) {
    pending.resolve(msg.data)
  } else {
    pending.reject(new Error(String(msg.error || "页面读取失败")))
  }
})

function callMainBridge<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    const timer = setTimeout(() => {
      pendingCalls.delete(requestId)
      reject(new Error("读取小红书页面数据超时，请刷新后重试"))
    }, 15000)
    pendingCalls.set(requestId, {
      resolve: (data) => resolve(data as T),
      reject,
      timer
    })
    window.postMessage(
      { channel: CHANNEL, direction: "to-main", requestId, action, payload },
      location.origin
    )
  })
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Fallback for restricted contexts
    }
  }
  const ta = document.createElement("textarea")
  ta.value = text
  ta.style.position = "fixed"
  ta.style.left = "-9999px"
  ta.style.top = "0"
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  const ok = document.execCommand("copy")
  ta.remove()
  if (!ok) throw new Error("写入剪贴板失败，请检查页面焦点")
}

async function enrichNoteTranscript(note: XhsNoteRecord): Promise<XhsNoteRecord> {
  if (!note.video_subtitle_url || note.video_transcript) return note
  try {
    const res = (await chrome.runtime.sendMessage({
      type: "FETCH_TEXT",
      url: note.video_subtitle_url
    })) as BridgeResponse<string>
    if (res?.ok && res.data) {
      note.video_transcript = parseWebVtt(res.data)
    }
  } catch {
    // Optional native subtitle; ignore fetch failures
  }
  return note
}

async function collectCurrentNote(includeBlogger: boolean): Promise<XhsNoteRecord> {
  const note = await callMainBridge<XhsNoteRecord>("EXTRACT_NOTE", { includeBlogger })
  return enrichNoteTranscript(note)
}

async function collectCurrentCreator(): Promise<XhsBloggerRecord> {
  return callMainBridge<XhsBloggerRecord>("EXTRACT_CREATOR", {})
}

async function executeSaveAction(params: {
  scope?: AccountScopeChoice
  isAdSample?: boolean
  brandName?: string
}): Promise<SaveClipResult> {
  const info = normalizeXhsIdFromUrl(location.href)
  const prefs = await loadPreferences()
  const scope = params.scope || prefs.defaultScope || "auto"

  if (info.kind === "note") {
    const record = await collectCurrentNote(prefs.autoFetchBloggerForNote)
    const res = (await chrome.runtime.sendMessage({
      type: "SAVE_NOTE",
      record,
      accountScope: scope,
      ...(typeof params.isAdSample === "boolean" ? { isAdSample: params.isAdSample } : {}),
      ...(typeof params.brandName === "string" ? { brandName: params.brandName } : {})
    })) as BridgeResponse<SaveClipResult>
    if (!res?.ok) {
      throw new Error(res?.installHint ? `${res.error}（${res.installHint}）` : res?.error || "入库失败")
    }
    return res.data
  }

  if (info.kind === "creator") {
    const record = await collectCurrentCreator()
    const res = (await chrome.runtime.sendMessage({
      type: "SAVE_CREATOR",
      record,
      accountScope: scope
    })) as BridgeResponse<SaveClipResult>
    if (!res?.ok) {
      throw new Error(res?.installHint ? `${res.error}（${res.installHint}）` : res?.error || "入库失败")
    }
    return res.data
  }

  throw new Error("请先打开小红书笔记详情或博主主页")
}

async function executeCopyAction(params: {
  format?: CopyFormat
  fieldKey?: string
}): Promise<{ kind: "note" | "creator"; label: string }> {
  const info = normalizeXhsIdFromUrl(location.href)
  const prefs = await loadPreferences()

  if (info.kind === "note") {
    const record = await collectCurrentNote(prefs.autoFetchBloggerForNote)
    if (params.fieldKey) {
      const col = NOTE_COLUMNS.find((c) => c.key === params.fieldKey)
      if (!col) throw new Error("未知字段")
      const single = (record as unknown as Record<string, unknown>)[col.key]
      const text = Array.isArray(single) ? single.join(",") : String(single ?? "").trim()
      if (!text) throw new Error(`当前笔记的「${col.name}」为空`)
      await copyTextToClipboard(text)
      return { kind: "note", label: col.name }
    }
    const text = formatRecordForCopy({
      record,
      columns: NOTE_COLUMNS,
      selectedKeys: prefs.copy.noteFields,
      prefs: prefs.copy,
      formatOverride: params.format
    })
    if (!text.trim()) throw new Error("没有可复制的笔记字段")
    await copyTextToClipboard(text)
    return { kind: "note", label: params.format ? params.format.toUpperCase() : "全部笔记字段" }
  }

  if (info.kind === "creator") {
    const record = await collectCurrentCreator()
    if (params.fieldKey) {
      const col = BLOGGER_COLUMNS.find((c) => c.key === params.fieldKey)
      if (!col) throw new Error("未知字段")
      const single = (record as unknown as Record<string, unknown>)[col.key]
      const text = Array.isArray(single) ? single.join(",") : String(single ?? "").trim()
      if (!text) throw new Error(`当前博主的「${col.name}」为空`)
      await copyTextToClipboard(text)
      return { kind: "creator", label: col.name }
    }
    const text = formatRecordForCopy({
      record,
      columns: BLOGGER_COLUMNS,
      selectedKeys: prefs.copy.bloggerFields,
      prefs: prefs.copy,
      formatOverride: params.format
    })
    if (!text.trim()) throw new Error("没有可复制的博主字段")
    await copyTextToClipboard(text)
    return { kind: "creator", label: params.format ? params.format.toUpperCase() : "全部博主字段" }
  }

  throw new Error("请先打开小红书笔记详情或博主主页")
}

const SHADOW_CSS = `
  :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif; }
  .rc-wrap { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 10px; border-radius: 10px; background: #ffffff; border: 1px solid rgba(23,24,28,0.10); box-shadow: 0 2px 8px rgba(0,0,0,0.04); color: #17181C; font-size: 12px; line-height: 1.4; box-sizing: border-box; flex-wrap: wrap; }
  .rc-wrap.floating { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; max-width: calc(100vw - 32px); box-shadow: 0 10px 28px rgba(0,0,0,0.14); }
  .rc-left { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .rc-dot { width: 8px; height: 8px; border-radius: 999px; background: #E8354D; flex-shrink: 0; }
  .rc-title { font-weight: 600; font-size: 12px; color: #17181C; white-space: nowrap; }
  .rc-lib { font-size: 11px; padding: 2px 6px; border-radius: 5px; font-weight: 500; white-space: nowrap; }
  .rc-lib.in { background: rgba(21,128,61,0.12); color: #15803D; }
  .rc-lib.out { background: #F4F3EF; color: #666A73; }
  .rc-scope { display: inline-flex; background: #F4F3EF; padding: 2px; border-radius: 7px; gap: 2px; }
  .rc-scope button { border: 0; background: transparent; color: #666A73; font-size: 11px; padding: 3px 7px; border-radius: 5px; cursor: pointer; font-weight: 500; transition: background 0.16s, color 0.16s; }
  .rc-scope button.active { background: #ffffff; color: #17181C; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
  .rc-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .rc-btn { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border-radius: 7px; font-size: 12px; font-weight: 500; cursor: pointer; border: 1px solid rgba(23,24,28,0.14); background: #ffffff; color: #17181C; transition: background 0.15s, border-color 0.15s, opacity 0.15s; white-space: nowrap; }
  .rc-btn:hover { background: #F7F6F2; }
  .rc-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .rc-btn-primary { background: #E8354D; border-color: #E8354D; color: #ffffff; }
  .rc-btn-primary:hover { background: #D42941; border-color: #D42941; }
  .rc-split { position: relative; display: inline-flex; }
  .rc-split-main { border-top-right-radius: 0; border-bottom-right-radius: 0; }
  .rc-split-arrow { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: 0; padding: 0 6px; }
  .rc-icon-btn { width: 28px; padding: 0; justify-content: center; color: #666A73; }
  .rc-menu { position: absolute; right: 0; bottom: calc(100% + 6px); min-width: 176px; background: #ffffff; border: 1px solid rgba(23,24,28,0.12); border-radius: 9px; box-shadow: 0 10px 24px rgba(0,0,0,0.14); padding: 4px; z-index: 2147483640; display: none; }
  .rc-menu.open { display: block; }
  .rc-menu-group { font-size: 10px; color: #8A8F99; padding: 5px 8px 3px; }
  .rc-menu button { width: 100%; text-align: left; border: 0; background: transparent; padding: 6px 8px; border-radius: 6px; font-size: 12px; color: #17181C; cursor: pointer; display: flex; align-items: center; justify-content: space-between; }
  .rc-menu button:hover { background: #F4F3EF; }
  .rc-status { width: 100%; display: none; align-items: center; gap: 5px; font-size: 11px; padding-top: 2px; }
  .rc-status.show { display: flex; }
  .rc-status.ok { color: #15803D; }
  .rc-status.err { color: #B91C1C; }
  .rc-spin { animation: rcSpin 0.8s linear infinite; }
  @keyframes rcSpin { to { transform: rotate(360deg); } }
`

class ActionBarManager {
  private currentKey = ""
  private hostEl: HTMLElement | null = null
  private shadow: ShadowRoot | null = null
  private selectedScope: AccountScopeChoice = "auto"
  private scopeManual = false
  private existsInLib = false
  private busy = false

  constructor() {
    void loadPreferences().then((p) => {
      if (!this.scopeManual && !this.existsInLib) {
        this.selectedScope = p.defaultScope
        this.updateScopeButtons()
      }
    })
  }

  public sync(): void {
    const info = normalizeXhsIdFromUrl(location.href)
    if (info.kind === "unknown") {
      this.unmount()
      return
    }
    const targetKey = `${info.kind}:${info.id}`
    const anchor = this.findMountTarget(info.kind)
    if (!anchor) return

    if (this.hostEl && this.currentKey === targetKey && this.hostEl.isConnected) {
      return
    }

    this.unmount()
    this.currentKey = targetKey
    this.scopeManual = false
    this.existsInLib = false
    this.mount(info.kind, anchor, info.id)
  }

  public onSavedExternal(kind: "note" | "creator", _id: string, accountScope: string): void {
    if (!this.shadow || !this.currentKey.startsWith(`${kind}:`)) return
    this.applyLibraryState(true, accountScope)
  }

  private updateScopeButtons(): void {
    if (!this.shadow) return
    this.shadow.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === this.selectedScope)
    })
  }

  private applyLibraryState(exists: boolean, accountScope?: string): void {
    if (!this.shadow) return
    this.existsInLib = exists
    const badge = this.shadow.querySelector("#rc-lib-badge") as HTMLElement | null
    const saveText = this.shadow.querySelector("#rc-save-btn span") as HTMLElement | null
    if (badge) {
      badge.hidden = false
      badge.className = `rc-lib ${exists ? "in" : "out"}`
      badge.textContent = exists ? (accountScope ? `已在库 · ${accountScope}` : "已在库") : "未入库"
    }
    if (saveText) {
      saveText.textContent = exists ? "更新对标" : "入对标库"
    }
    if (
      exists &&
      !this.scopeManual &&
      (accountScope === "青城 AI" || accountScope === "青城 AIGC")
    ) {
      this.selectedScope = accountScope
      this.updateScopeButtons()
    }
  }

  private async refreshSyncState(kind: "note" | "creator", itemId: string): Promise<void> {
    const keySnapshot = `${kind}:${itemId}`
    try {
      const [bridgeRes, lookupRes] = await Promise.all([
        chrome.runtime.sendMessage({ type: "BRIDGE_STATUS" }) as Promise<BridgeResponse<NativeBridgeStatus>>,
        chrome.runtime.sendMessage({
          type: "LOOKUP_ITEM",
          kind,
          id: itemId,
          url: location.href
        }) as Promise<BridgeResponse<LookupItemResult>>
      ])
      if (this.currentKey !== keySnapshot || !this.shadow) return

      if (bridgeRes?.ok && bridgeRes.data.connected && bridgeRes.data.config?.default_scope) {
        const cfgScope = bridgeRes.data.config.default_scope
        if (!this.scopeManual && !this.existsInLib) {
          this.selectedScope = cfgScope
          this.updateScopeButtons()
        }
      }
      if (lookupRes?.ok && lookupRes.data) {
        this.applyLibraryState(lookupRes.data.exists, lookupRes.data.accountScope)
      }
    } catch {
      // Optional live status check; ignore if host unavailable
    }
  }

  private findMountTarget(kind: "note" | "creator"): { el: Element; mode: "before" | "append" | "floating" } | null {
    if (kind === "note") {
      const noteContent = document.querySelector("#noteContainer div.interaction-container div.note-content")
      if (noteContent) return { el: noteContent, mode: "before" }
      const noteContainer = document.querySelector("#noteContainer")
      if (noteContainer) return { el: document.body, mode: "floating" }
      return null
    }
    const infoEl = document.querySelector("#userPageContainer .user-info .info-part .info")
    if (infoEl) return { el: infoEl, mode: "append" }
    const userContainer = document.querySelector("#userPageContainer")
    if (userContainer) return { el: document.body, mode: "floating" }
    return null
  }

  private unmount(): void {
    document.querySelectorAll(`[${HOST_ATTR}]`).forEach((el) => el.remove())
    this.hostEl = null
    this.shadow = null
    this.currentKey = ""
  }

  private mount(
    kind: "note" | "creator",
    anchor: { el: Element; mode: "before" | "append" | "floating" },
    itemId: string
  ): void {
    const host = document.createElement("div")
    host.setAttribute(HOST_ATTR, kind)
    host.style.margin = anchor.mode === "floating" ? "0" : "8px 0"
    const shadow = host.attachShadow({ mode: "open" })
    this.hostEl = host
    this.shadow = shadow

    const quickFields =
      kind === "note"
        ? [
            { key: "note_id", label: "复制笔记ID" },
            { key: "title", label: "复制笔记标题" },
            { key: "content", label: "复制笔记正文" },
            { key: "user.user_id", label: "复制博主ID" },
            { key: "user.nickname", label: "复制博主昵称" }
          ]
        : [
            { key: "user_id", label: "复制博主ID" },
            { key: "red_id", label: "复制小红书号" },
            { key: "nickname", label: "复制博主昵称" },
            { key: "desc", label: "复制博主简介" }
          ]

    const copyLabel = kind === "note" ? "复制笔记信息" : "复制博主信息"
    const badgeLabel = kind === "note" ? "笔记 · 29字段" : "博主 · 19字段"

    shadow.innerHTML = `
      <style>${SHADOW_CSS}</style>
      <div class="rc-wrap ${anchor.mode === "floating" ? "floating" : ""}">
        <div class="rc-left">
          <span class="rc-dot"></span>
          <span class="rc-title">${badgeLabel}</span>
          <span class="rc-lib" id="rc-lib-badge" hidden></span>
          <div class="rc-scope" role="group" aria-label="归属账号">
            <button type="button" data-scope="auto" class="${this.selectedScope === "auto" ? "active" : ""}">自动</button>
            <button type="button" data-scope="青城 AI" class="${this.selectedScope === "青城 AI" ? "active" : ""}">AI</button>
            <button type="button" data-scope="青城 AIGC" class="${this.selectedScope === "青城 AIGC" ? "active" : ""}">AIGC</button>
          </div>
        </div>
        <div class="rc-actions">
          <button type="button" class="rc-btn rc-btn-primary" id="rc-save-btn">
            ${iconBookmarkPlus(14)}
            <span>入对标库</span>
          </button>
          <div class="rc-split">
            <button type="button" class="rc-btn rc-split-main" id="rc-copy-btn">
              ${iconCopy(14)}
              <span>${copyLabel}</span>
            </button>
            <button type="button" class="rc-btn rc-split-arrow" id="rc-menu-btn" aria-label="更多复制选项">
              ${iconChevronDown(13)}
            </button>
            <div class="rc-menu" id="rc-menu">
              <div class="rc-menu-group">导出格式</div>
              <button type="button" data-format="default">键值对文本（默认）</button>
              <button type="button" data-format="json">JSON 格式</button>
              <button type="button" data-format="csv">CSV 表格行</button>
              <button type="button" data-format="tsv">TSV（直贴表格）</button>
              <div class="rc-menu-group">单字段快捷复制</div>
              ${quickFields.map((f) => `<button type="button" data-field="${f.key}">${f.label}</button>`).join("")}
            </div>
          </div>
          <button type="button" class="rc-btn rc-icon-btn" id="rc-opt-btn" title="打开 RedClipper 设置" aria-label="设置">
            ${iconSettings(14)}
          </button>
        </div>
        <div class="rc-status" id="rc-status" role="status"></div>
      </div>
    `

    if (anchor.mode === "before" && anchor.el.parentElement) {
      anchor.el.parentElement.insertBefore(host, anchor.el)
    } else if (anchor.mode === "append") {
      anchor.el.appendChild(host)
    } else {
      document.body.appendChild(host)
    }

    this.bindEvents(kind)
    void this.refreshSyncState(kind, itemId)
  }

  private setStatus(msg: string, tone: "ok" | "err" | "" = ""): void {
    const el = this.shadow?.querySelector("#rc-status") as HTMLElement | null
    if (!el) return
    if (!msg) {
      el.className = "rc-status"
      el.innerHTML = ""
      return
    }
    const icon = tone === "ok" ? iconCheck(13) : tone === "err" ? iconAlertCircle(13) : iconLoader(13)
    el.className = `rc-status show ${tone}`
    el.innerHTML = `${icon}<span>${this.escapeHtml(msg)}</span>`
  }

  private escapeHtml(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  }

  private setBusy(busy: boolean): void {
    this.busy = busy
    const saveBtn = this.shadow?.querySelector("#rc-save-btn") as HTMLButtonElement | null
    const copyBtn = this.shadow?.querySelector("#rc-copy-btn") as HTMLButtonElement | null
    if (saveBtn) saveBtn.disabled = busy
    if (copyBtn) copyBtn.disabled = busy
  }

  private bindEvents(kind: "note" | "creator"): void {
    if (!this.shadow) return
    const menu = this.shadow.querySelector("#rc-menu") as HTMLElement | null
    const scopeBtns = this.shadow.querySelectorAll<HTMLButtonElement>("[data-scope]")
    scopeBtns.forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation()
        this.scopeManual = true
        this.selectedScope = btn.dataset.scope as AccountScopeChoice
        scopeBtns.forEach((b) => b.classList.toggle("active", b === btn))
      })
    })

    this.shadow.querySelector("#rc-opt-btn")?.addEventListener("click", (e) => {
      e.stopPropagation()
      void chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" })
    })

    this.shadow.querySelector("#rc-save-btn")?.addEventListener("click", async (e) => {
      e.stopPropagation()
      if (this.busy) return
      this.setBusy(true)
      this.setStatus(kind === "note" ? "正在采集笔记与博主数据…" : "正在采集博主数据…")
      try {
        const res = await executeSaveAction({ scope: this.selectedScope })
        const verb = res.action === "added" ? "已新增入库" : "已更新入库"
        this.applyLibraryState(true, res.accountScope)
        this.setStatus(`${verb}（${res.accountScope}）`, "ok")
      } catch (err) {
        this.setStatus(err instanceof Error ? err.message : "采集失败", "err")
      } finally {
        this.setBusy(false)
      }
    })

    const runCopy = async (opts: { format?: CopyFormat; fieldKey?: string }) => {
      if (this.busy) return
      menu?.classList.remove("open")
      this.setBusy(true)
      this.setStatus("正在提取字段…")
      try {
        const res = await executeCopyAction(opts)
        this.setStatus(`已复制：${res.label}`, "ok")
      } catch (err) {
        this.setStatus(err instanceof Error ? err.message : "复制失败", "err")
      } finally {
        this.setBusy(false)
      }
    }

    this.shadow.querySelector("#rc-copy-btn")?.addEventListener("click", (e) => {
      e.stopPropagation()
      void runCopy({})
    })

    this.shadow.querySelector("#rc-menu-btn")?.addEventListener("click", (e) => {
      e.stopPropagation()
      menu?.classList.toggle("open")
    })

    this.shadow.querySelectorAll<HTMLButtonElement>("[data-format]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation()
        void runCopy({ format: btn.dataset.format as CopyFormat })
      })
    })

    this.shadow.querySelectorAll<HTMLButtonElement>("[data-field]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation()
        void runCopy({ fieldKey: btn.dataset.field })
      })
    })

    document.addEventListener(
      "click",
      () => {
        menu?.classList.remove("open")
      },
      { passive: true }
    )
  }
}

const barManager = new ActionBarManager()
let syncTimer: ReturnType<typeof setTimeout> | null = null

function scheduleSync(): void {
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    barManager.sync()
  }, 180)
}

const observer = new MutationObserver(() => scheduleSync())
observer.observe(document.documentElement, { childList: true, subtree: true })

for (const fn of ["pushState", "replaceState"] as const) {
  const orig = history[fn]
  history[fn] = function (...args: Parameters<typeof orig>) {
    const ret = orig.apply(this, args)
    scheduleSync()
    return ret
  }
}
window.addEventListener("popstate", scheduleSync)
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", scheduleSync, { once: true })
} else {
  scheduleSync()
}

chrome.runtime.onMessage.addListener(
  (message: ContentRequest, _sender, sendResponse: (res: unknown) => void) => {
    void (async () => {
      try {
        if (message.type === "GET_PAGE_SUMMARY") {
          const summary = await callMainBridge<PageContextSummary>("INSPECT_CURRENT_PAGE", {})
          sendResponse({ ok: true, summary })
          return
        }
        if (message.type === "COLLECT_AND_SAVE") {
          const res = await executeSaveAction({
            scope: message.accountScope,
            isAdSample: message.isAdSample,
            brandName: message.brandName
          })
          barManager.onSavedExternal(res.kind, res.id, res.accountScope)
          sendResponse({ ok: true, data: res })
          return
        }
        if (message.type === "COLLECT_AND_COPY") {
          const res = await executeCopyAction({
            format: message.format,
            fieldKey: message.fieldKey
          })
          sendResponse({ ok: true, data: res })
          return
        }
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "页面操作失败"
        })
      }
    })()
    return true
  }
)
