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
import { loadPreferences, resolveEffectiveUsageMode } from "../shared/prefs"
import type {
  AccountScopeChoice,
  CopyFormat,
  EffectiveUsageMode,
  LookupItemResult,
  NativeBridgeStatus,
  PageContextSummary,
  RecentClipItem,
  UsageModePreference,
  XhsBloggerRecord,
  XhsNoteRecord
} from "../shared/types"
import { normalizeXhsIdFromUrl } from "../shared/xhs-extract"

const CHANNEL = "REDCLIPPER_BRIDGE_V1"
const HOST_ATTR = "data-redclipper-bar"
let syncTimer: ReturnType<typeof setTimeout> | null = null
let lastUrl = location.href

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
  if (msg.event === "URL_CHANGE") {
    lastUrl = location.href
    scheduleSync(true)
    return
  }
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

async function collectCurrentNote(): Promise<XhsNoteRecord> {
  return callMainBridge<XhsNoteRecord>("EXTRACT_NOTE", {})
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
    const record = await collectCurrentNote()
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
    const record = await collectCurrentNote()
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
  [hidden] { display: none !important; }
  .rc-wrap { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 5px 7px; border-radius: 12px; background: rgba(255,255,255,0.98); backdrop-filter: blur(8px); border: 1px solid rgba(23,24,28,0.11); box-shadow: 0 6px 20px rgba(23,24,28,0.10), 0 1px 3px rgba(23,24,28,0.05); color: #17181C; font-size: 11px; line-height: 1.3; box-sizing: border-box; flex-wrap: nowrap; white-space: nowrap; }
  .rc-wrap.floating { position: fixed; top: 12px; right: 20px; z-index: 2147483640; max-width: calc(100vw - 32px); box-shadow: 0 6px 20px rgba(23,24,28,0.11), 0 1px 3px rgba(23,24,28,0.05); }
  .rc-wrap.collapsed { padding: 6px 10px; border-radius: 10px; cursor: pointer; }
  .rc-wrap.collapsed:hover { border-color: rgba(23,24,28,0.22); }
  .rc-wrap:not(.collapsed) .rc-title { display: none; }
  .rc-wrap.collapsed .rc-scope-wrap, .rc-wrap.collapsed .rc-actions, .rc-wrap.collapsed .rc-status { display: none !important; }
  .rc-dock { position: fixed; top: 12px; right: 20px; z-index: 2147483640; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; pointer-events: none; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif; }
  .rc-dock-pill { pointer-events: auto; display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 10px; background: rgba(255,255,255,0.98); backdrop-filter: blur(8px); color: #17181C; border: 1px solid rgba(23,24,28,0.11); box-shadow: 0 6px 20px rgba(23,24,28,0.10), 0 1px 3px rgba(23,24,28,0.05); font-size: 11px; cursor: pointer; transition: border-color 0.15s, box-shadow 0.15s; }
  .rc-dock-pill:hover { border-color: rgba(23,24,28,0.22); box-shadow: 0 8px 24px rgba(23,24,28,0.14); }
  .rc-dock-brand { font-weight: 700; color: #17181C; }
  .rc-dock-sub { font-size: 11px; color: #666A73; }
  .rc-dock-sub.ok { color: #15803D; font-weight: 500; }
  .rc-dock-card { pointer-events: auto; width: 268px; background: #ffffff; border: 1px solid rgba(23,24,28,0.11); border-radius: 12px; box-shadow: 0 10px 28px rgba(23,24,28,0.14), 0 2px 6px rgba(23,24,28,0.06); padding: 10px 11px; color: #17181C; font-size: 12px; display: none; }
  .rc-dock-card.open { display: block; }
  .rc-dock-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; font-weight: 600; }
  .rc-dock-hint { margin: 0 0 8px; font-size: 11px; color: #666A73; line-height: 1.45; }
  .rc-dock-recent { display: flex; flex-direction: column; gap: 5px; margin-bottom: 8px; max-height: 138px; overflow-y: auto; }
  .rc-dock-item { padding: 6px 8px; border-radius: 8px; background: #F7F6F2; border: 1px solid rgba(23,24,28,0.06); font-size: 11px; color: #17181C; text-decoration: none; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: background 0.15s; }
  .rc-dock-item:hover { background: #EFECE6; }
  .rc-dock-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .rc-dock-foot .rc-btn { height: 26px; padding: 0 10px; border-radius: 7px; }
  .rc-left { display: flex; align-items: center; gap: 5px; min-width: 0; flex-wrap: nowrap; }
  .rc-dot { width: 7px; height: 7px; border-radius: 2.5px; background: #E8354D; flex-shrink: 0; }
  .rc-title { font-weight: 600; font-size: 11px; color: #17181C; white-space: nowrap; }
  .rc-lib { font-size: 11px; padding: 2px 6px; border-radius: 6px; font-weight: 500; white-space: nowrap; line-height: 1.25; }
  .rc-lib.in { background: rgba(21,128,61,0.12); color: #15803D; }
  .rc-lib.out { background: #F4F3EF; color: #666A73; }
  .rc-scope-wrap { position: relative; display: inline-flex; }
  .rc-scope-btn { border: 1px solid rgba(23,24,28,0.08); background: #F7F6F2; color: #17181C; font-size: 11px; height: 24px; padding: 0 7px; border-radius: 7px; cursor: pointer; font-weight: 500; display: inline-flex; align-items: center; gap: 2px; white-space: nowrap; }
  .rc-scope-btn:hover { background: #EFECE6; }
  .rc-scope-menu { left: 0; right: auto; min-width: 112px; }
  .rc-scope-menu button.active { background: rgba(232,53,77,0.08); color: #E8354D; font-weight: 600; }
  .rc-actions { display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; }
  .rc-btn { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 9px; border-radius: 7px; font-size: 11px; font-weight: 500; cursor: pointer; border: 1px solid rgba(23,24,28,0.12); background: #ffffff; color: #17181C; transition: background 0.15s, border-color 0.15s, opacity 0.15s; white-space: nowrap; box-sizing: border-box; }
  .rc-btn:hover { background: #F7F6F2; }
  .rc-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .rc-btn-primary { background: #E8354D; border-color: #E8354D; color: #ffffff; }
  .rc-btn-primary:hover { background: #D42941; border-color: #D42941; }
  .rc-btn-primary.rc-split-arrow { border-left: 1px solid rgba(255,255,255,0.28); }
  .rc-btn-primary.rc-split-arrow:hover { border-left-color: rgba(255,255,255,0.34); }
  .rc-split { position: relative; display: inline-flex; }
  .rc-split-main { border-top-right-radius: 0; border-bottom-right-radius: 0; }
  .rc-split-arrow { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: 0; padding: 0 5px; }
  .rc-icon-btn { width: 24px; padding: 0; justify-content: center; color: #666A73; }
  .rc-menu { position: absolute; right: 0; top: calc(100% + 6px); bottom: auto; min-width: 168px; background: #ffffff; border: 1px solid rgba(23,24,28,0.11); border-radius: 10px; box-shadow: 0 10px 26px rgba(23,24,28,0.14); padding: 4px; z-index: 2147483645; display: none; }
  .rc-menu.open { display: block; }
  .rc-menu-group { font-size: 10px; color: #8A8F99; padding: 5px 8px 3px; }
  .rc-menu button { width: 100%; text-align: left; border: 0; background: transparent; padding: 6px 8px; border-radius: 6px; font-size: 12px; color: #17181C; cursor: pointer; display: flex; align-items: center; justify-content: space-between; }
  .rc-menu button:hover { background: #F7F6F2; }
  .rc-status { position: absolute; right: 0; top: calc(100% + 6px); width: max-content; max-width: min(320px, calc(100vw - 32px)); display: none; align-items: center; gap: 5px; font-size: 11px; padding: 5px 10px; border-radius: 10px; background: #ffffff; border: 1px solid rgba(23,24,28,0.11); box-shadow: 0 6px 18px rgba(23,24,28,0.10); z-index: 2147483644; }
  .rc-status.show { display: flex; }
  .rc-status.ok { color: #15803D; }
  .rc-status.err { color: #B91C1C; }
  .rc-spin { animation: rcSpin 0.8s linear infinite; }
  @keyframes rcSpin { to { transform: rotate(360deg); } }
`

function shortScopeLabel(scope: string): string {
  if (scope === "auto") return "自动"
  const clean = scope.trim()
  if (!clean) return "默认"
  return clean.length > 7 ? `${clean.slice(0, 6)}…` : clean
}

function isEventInside(event: Event, targets: Array<EventTarget | null>): boolean {
  const valid = targets.filter((t): t is EventTarget => t !== null)
  if (valid.length === 0) return false
  const path = typeof event.composedPath === "function" ? event.composedPath() : []
  for (const target of valid) {
    if (path.includes(target)) return true
    if (target instanceof Node && event.target instanceof Node && target.contains(event.target)) {
      return true
    }
  }
  return false
}

class ActionBarManager {
  private currentKey = ""
  private currentMode: "before" | "append" | "floating" | "dock" | "" = ""
  private lastKind: "note" | "creator" | "unknown" = "unknown"
  private lastItemId = ""
  private hostEl: HTMLElement | null = null
  private shadow: ShadowRoot | null = null
  private selectedScope: AccountScopeChoice = "auto"
  private availableScopes: string[] = ["默认分组"]
  private usageModePref: UsageModePreference = "auto"
  private effectiveMode: EffectiveUsageMode = "copy"
  private lastBridgeConnected = false
  private lastStandaloneTotal = 0
  private libraryBadgeLoaded = false
  private scopeManual = false
  private existsInLib = false
  private dockOpen = false
  private busy = false
  private outsideAbort: AbortController | null = null
  private statusTimer: ReturnType<typeof setTimeout> | null = null
  private bridgeMetaLoadedAt = 0
  private lastRefreshAt = 0
  private refreshInFlight = false

  constructor() {
    void loadPreferences().then((p) => {
      this.usageModePref = p.usageMode
      if (p.usageMode === "copy" || p.usageMode === "library") {
        this.effectiveMode = p.usageMode
      }
      if (!this.scopeManual && !this.existsInLib) {
        this.selectedScope = p.defaultScope
        this.updateScopeButtons()
      }
      if (this.shadow && this.hostEl?.isConnected) {
        this.applyUsageModeUI(this.effectiveMode)
      }
    })
  }

  public sync(): void {
    const info = normalizeXhsIdFromUrl(location.href)
    if (info.kind === "unknown") {
      if (!document.body) return
      const dockKey = "dock:browse"
      if (this.hostEl && this.currentKey === dockKey && this.currentMode === "dock" && this.hostEl.isConnected) {
        return
      }
      this.unmount()
      this.currentKey = dockKey
      this.currentMode = "dock"
      this.lastKind = "unknown"
      this.lastItemId = ""
      this.mountDock()
      return
    }

    const targetKey = `${info.kind}:${info.id}`
    const anchor = this.findMountTarget(info.kind)
    if (!anchor) return

    if (
      this.hostEl &&
      this.currentKey === targetKey &&
      this.currentMode === anchor.mode &&
      this.hostEl.isConnected
    ) {
      return
    }

    this.unmount()
    this.currentKey = targetKey
    this.currentMode = anchor.mode
    this.lastKind = info.kind
    this.lastItemId = info.id
    this.scopeManual = false
    this.existsInLib = false
    this.libraryBadgeLoaded = false
    this.mount(info.kind, anchor, info.id)
  }

  public refreshCurrentState(force = false): void {
    if (!this.shadow || !this.hostEl?.isConnected) return
    const now = Date.now()
    if (!force && (this.refreshInFlight || now - this.lastRefreshAt < 4000)) return
    this.lastRefreshAt = now
    if (this.currentMode === "dock") {
      void this.refreshDockState()
    } else if (this.lastKind === "note" || this.lastKind === "creator") {
      void this.refreshSyncState(this.lastKind, this.lastItemId)
    }
  }

  public onSavedExternal(kind: "note" | "creator", _id: string, accountScope: string): void {
    if (!this.shadow || !this.currentKey.startsWith(`${kind}:`)) return
    if (this.effectiveMode !== "library") return
    this.applyLibraryState(true, accountScope)
  }

  private applyUsageModeUI(mode: EffectiveUsageMode): void {
    if (!this.shadow) return
    const isCopyOnly = mode === "copy"
    if (this.currentMode === "dock") {
      const pill = this.shadow.querySelector("#rc-dock-pill") as HTMLElement | null
      const sub = this.shadow.querySelector("#rc-dock-sub") as HTMLElement | null
      const hint = this.shadow.querySelector("#rc-dock-hint") as HTMLElement | null
      const recentBox = this.shadow.querySelector("#rc-dock-recent") as HTMLElement | null
      const refreshBtn = this.shadow.querySelector("#rc-dock-refresh") as HTMLElement | null
      const optBtn = this.shadow.querySelector("#rc-dock-opt") as HTMLElement | null
      if (isCopyOnly) {
        if (pill) pill.title = "展开 RedClipper（仅复制模式）"
        if (sub) {
          sub.className = "rc-dock-sub"
          sub.textContent = "仅复制"
        }
        if (hint) hint.textContent = "点开任意笔记详情或博主主页，右上角会自动显示一键复制按钮。如需存库或接 AI，点设置按需开启。"
        if (recentBox) recentBox.hidden = true
        if (refreshBtn) refreshBtn.hidden = true
        if (optBtn) optBtn.textContent = "设置与格式"
      } else {
        if (pill) pill.title = "展开 RedClipper 状态与最近采集"
        if (hint) hint.textContent = "点开任意笔记详情或博主主页，右上角会自动显示采集与复制卡片。"
        if (recentBox) recentBox.hidden = false
        if (refreshBtn) refreshBtn.hidden = false
        if (optBtn) optBtn.textContent = "设置与升级"
      }
      return
    }

    const badge = this.shadow.querySelector("#rc-lib-badge") as HTMLElement | null
    const scopeWrap = this.shadow.querySelector(".rc-scope-wrap") as HTMLElement | null
    const saveBtn = this.shadow.querySelector("#rc-save-btn") as HTMLButtonElement | null
    const copyBtn = this.shadow.querySelector("#rc-copy-btn") as HTMLButtonElement | null
    const copyText = this.shadow.querySelector("#rc-copy-btn span") as HTMLElement | null
    const menuBtn = this.shadow.querySelector("#rc-menu-btn") as HTMLButtonElement | null
    const optBtn = this.shadow.querySelector("#rc-opt-btn") as HTMLButtonElement | null
    const scopeMenu = this.shadow.querySelector("#rc-scope-menu") as HTMLElement | null

    if (badge) badge.hidden = isCopyOnly || !this.libraryBadgeLoaded
    if (scopeWrap) scopeWrap.hidden = isCopyOnly || this.availableScopes.length <= 1
    if (isCopyOnly) scopeMenu?.classList.remove("open")
    if (saveBtn) saveBtn.hidden = isCopyOnly
    copyBtn?.classList.toggle("rc-btn-primary", isCopyOnly)
    menuBtn?.classList.toggle("rc-btn-primary", isCopyOnly)
    if (copyText) {
      copyText.textContent = isCopyOnly
        ? this.lastKind === "creator"
          ? "复制博主"
          : "复制笔记"
        : "复制"
    }
    if (optBtn) {
      optBtn.title = isCopyOnly ? "打开 RedClipper 设置与复制格式" : "打开 RedClipper 设置"
    }
  }

  private renderScopeButtons(): void {
    if (!this.shadow) return
    const wrap = this.shadow.querySelector(".rc-scope-wrap") as HTMLElement | null
    const multiScope = this.availableScopes.length > 1
    if (wrap) wrap.hidden = this.effectiveMode === "copy" || !multiScope
    const menu = this.shadow.querySelector("#rc-scope-menu") as HTMLElement | null
    if (!menu) return
    if (!multiScope) {
      menu.classList.remove("open")
      menu.innerHTML = ""
      return
    }
    menu.innerHTML = [
      `<button type="button" data-scope="auto" class="${this.selectedScope === "auto" ? "active" : ""}">自动判断</button>`,
      ...this.availableScopes.map(
        (sc) =>
          `<button type="button" data-scope="${this.escapeHtml(sc)}" class="${this.selectedScope === sc ? "active" : ""}">${this.escapeHtml(sc)}</button>`
      )
    ].join("")
    menu.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation()
        this.scopeManual = true
        this.selectedScope = (btn.dataset.scope || "auto") as AccountScopeChoice
        this.updateScopeButtons()
        menu.classList.remove("open")
      })
    })
    this.updateScopeButtons()
  }

  private updateScopeButtons(): void {
    if (!this.shadow) return
    const label = this.shadow.querySelector("#rc-scope-label") as HTMLElement | null
    if (label) {
      label.textContent = shortScopeLabel(this.selectedScope)
    }
    this.shadow.querySelectorAll<HTMLButtonElement>("[data-scope]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.scope === this.selectedScope)
    })
  }

  private applyLibraryState(exists: boolean, accountScope?: string): void {
    if (!this.shadow) return
    this.existsInLib = exists
    this.libraryBadgeLoaded = true
    const badge = this.shadow.querySelector("#rc-lib-badge") as HTMLElement | null
    const saveBtn = this.shadow.querySelector("#rc-save-btn") as HTMLButtonElement | null
    const saveText = this.shadow.querySelector("#rc-save-btn span") as HTMLElement | null
    if (badge) {
      badge.hidden = this.effectiveMode === "copy"
      badge.className = `rc-lib ${exists ? "in" : "out"}`
      badge.textContent = exists ? "已在库" : "未入库"
      badge.title = exists && accountScope ? `已在库 · ${accountScope}` : exists ? "已在库" : "尚未存入对标库"
    }
    if (saveText) {
      saveText.textContent = exists ? "更新对标" : "入对标库"
    }
    if (saveBtn) {
      saveBtn.title = exists ? "重新抓取并更新对标库记录" : "采集并存入本地对标库"
    }
    if (exists && !this.scopeManual && accountScope && this.availableScopes.includes(accountScope)) {
      this.selectedScope = accountScope as AccountScopeChoice
      this.updateScopeButtons()
    }
  }

  private async refreshSyncState(kind: "note" | "creator", itemId: string): Promise<void> {
    const keySnapshot = `${kind}:${itemId}`
    this.refreshInFlight = true
    try {
      const prefs = await loadPreferences()
      if (this.currentKey !== keySnapshot || !this.shadow) return
      this.usageModePref = prefs.usageMode
      if (this.usageModePref === "copy") {
        this.effectiveMode = "copy"
        this.applyUsageModeUI("copy")
        return
      }

      const needBridgeMeta = Date.now() - this.bridgeMetaLoadedAt > 60000
      if (needBridgeMeta) {
        const bridgeRes = (await chrome.runtime.sendMessage({
          type: "BRIDGE_STATUS"
        })) as BridgeResponse<NativeBridgeStatus>
        if (this.currentKey !== keySnapshot || !this.shadow) return
        if (bridgeRes?.ok) {
          this.bridgeMetaLoadedAt = Date.now()
          this.lastBridgeConnected = Boolean(bridgeRes.data.connected)
          this.lastStandaloneTotal =
            (bridgeRes.data.standaloneNotesCount ?? (bridgeRes.data.connected ? 0 : bridgeRes.data.notesCount ?? 0)) +
            (bridgeRes.data.standaloneCreatorsCount ?? (bridgeRes.data.connected ? 0 : bridgeRes.data.creatorsCount ?? 0))
          if (
            Array.isArray(bridgeRes.data.availableScopes) &&
            bridgeRes.data.availableScopes.length &&
            JSON.stringify(bridgeRes.data.availableScopes) !== JSON.stringify(this.availableScopes)
          ) {
            this.availableScopes = bridgeRes.data.availableScopes
            this.renderScopeButtons()
          }
          const cfgScope = bridgeRes.data.config?.default_scope
          if (cfgScope && !this.scopeManual && !this.existsInLib) {
            this.selectedScope = cfgScope
            this.updateScopeButtons()
          }
        }
      }

      this.effectiveMode = resolveEffectiveUsageMode(this.usageModePref, {
        connected: this.lastBridgeConnected,
        standaloneTotal: this.lastStandaloneTotal
      })
      this.applyUsageModeUI(this.effectiveMode)
      if (this.effectiveMode !== "library") return

      const lookupRes = (await chrome.runtime.sendMessage({
        type: "LOOKUP_ITEM",
        kind,
        id: itemId,
        url: location.href
      })) as BridgeResponse<LookupItemResult>
      if (this.currentKey !== keySnapshot || !this.shadow) return
      if (lookupRes?.ok && lookupRes.data) {
        this.applyLibraryState(lookupRes.data.exists, lookupRes.data.accountScope)
      }
    } catch {
      // Optional live status check; ignore if host unavailable
    } finally {
      this.refreshInFlight = false
    }
  }

  private async refreshDockState(): Promise<void> {
    const keySnapshot = this.currentKey
    this.refreshInFlight = true
    try {
      const prefs = await loadPreferences()
      if (this.currentKey !== keySnapshot || !this.shadow) return
      this.usageModePref = prefs.usageMode
      if (this.usageModePref === "copy") {
        this.effectiveMode = "copy"
        this.applyUsageModeUI("copy")
        return
      }

      const bridgeRes = (await chrome.runtime.sendMessage({
        type: "BRIDGE_STATUS"
      })) as BridgeResponse<NativeBridgeStatus>
      if (this.currentKey !== keySnapshot || !this.shadow) return
      if (bridgeRes?.ok) {
        this.bridgeMetaLoadedAt = Date.now()
        this.lastBridgeConnected = Boolean(bridgeRes.data.connected)
        this.lastStandaloneTotal =
          (bridgeRes.data.standaloneNotesCount ?? (bridgeRes.data.connected ? 0 : bridgeRes.data.notesCount ?? 0)) +
          (bridgeRes.data.standaloneCreatorsCount ?? (bridgeRes.data.connected ? 0 : bridgeRes.data.creatorsCount ?? 0))
      }
      this.effectiveMode = resolveEffectiveUsageMode(this.usageModePref, {
        connected: this.lastBridgeConnected,
        standaloneTotal: this.lastStandaloneTotal
      })
      this.applyUsageModeUI(this.effectiveMode)
      if (this.effectiveMode !== "library") return

      const sub = this.shadow.querySelector("#rc-dock-sub") as HTMLElement | null
      const recentBox = this.shadow.querySelector("#rc-dock-recent") as HTMLElement | null
      if (bridgeRes?.ok && (bridgeRes.data.connected || bridgeRes.data.standalone)) {
        if (sub) {
          const total = (bridgeRes.data.notesCount ?? 0) + (bridgeRes.data.creatorsCount ?? 0)
          sub.className = "rc-dock-sub ok"
          if (bridgeRes.data.connected) {
            sub.textContent =
              bridgeRes.data.mode === "workbench" ? `已连工作台 · ${total} 条` : `已连本地库 · ${total} 条`
          } else {
            sub.textContent = `独立模式 · ${total} 条`
          }
        }
        if (recentBox) {
          const items = (bridgeRes.data.recent || []).slice(0, 3) as RecentClipItem[]
          recentBox.innerHTML = items.length
            ? items
                .map((it) => {
                  const safeHref = this.sanitizeHttpUrl(it.url)
                  const label = `${it.kind === "note" ? "[笔记]" : "[博主]"} ${this.escapeHtml(it.title)} · ${this.escapeHtml(it.accountScope)}`
                  return safeHref
                    ? `<a class="rc-dock-item" href="${this.escapeHtml(safeHref)}" target="_blank" rel="noreferrer noopener">${label}</a>`
                    : `<span class="rc-dock-item">${label}</span>`
                })
                .join("")
            : '<div class="rc-dock-hint">暂无采集记录，点开任意小红书笔记或博主即可入库。</div>'
        }
      } else if (sub) {
        sub.className = "rc-dock-sub"
        sub.textContent = "独立模式（点开查看）"
      }
    } catch {
      // Ignore transient errors
    } finally {
      this.refreshInFlight = false
    }
  }

  private closeDockCard(): void {
    if (!this.dockOpen) return
    this.dockOpen = false
    this.shadow?.querySelector("#rc-dock-card")?.classList.remove("open")
  }

  private bindOutsideDismiss(
    rules: Array<{ getTargets: () => Array<EventTarget | null>; onOutside: () => void }>
  ): void {
    this.outsideAbort?.abort()
    const controller = new AbortController()
    this.outsideAbort = controller
    const { signal } = controller
    let pointerDownHits = rules.map(() => false)
    let resetTimer: ReturnType<typeof setTimeout> | null = null

    const clearTimer = () => {
      if (resetTimer) {
        clearTimeout(resetTimer)
        resetTimer = null
      }
    }
    signal.addEventListener("abort", clearTimer, { once: true })

    window.addEventListener(
      "pointerdown",
      (e) => {
        clearTimer()
        pointerDownHits = rules.map((rule) => {
          const inside = isEventInside(e, rule.getTargets())
          if (!inside) rule.onOutside()
          return inside
        })
      },
      { capture: true, passive: true, signal }
    )

    const scheduleReset = () => {
      clearTimer()
      resetTimer = setTimeout(() => {
        resetTimer = null
        pointerDownHits = rules.map(() => false)
      }, 100)
    }

    window.addEventListener("pointerup", scheduleReset, { capture: true, passive: true, signal })
    window.addEventListener("pointercancel", scheduleReset, { capture: true, passive: true, signal })

    window.addEventListener(
      "click",
      (e) => {
        clearTimer()
        rules.forEach((rule, idx) => {
          const wasDownInside = pointerDownHits[idx]
          pointerDownHits[idx] = false
          if (wasDownInside) return
          if (!isEventInside(e, rule.getTargets())) {
            rule.onOutside()
          }
        })
      },
      { capture: true, passive: true, signal }
    )

    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          rules.forEach((rule) => rule.onOutside())
        }
      },
      { capture: true, passive: true, signal }
    )
  }

  private mountDock(): void {
    const host = document.createElement("div")
    host.setAttribute(HOST_ATTR, "dock")
    const shadow = host.attachShadow({ mode: "open" })
    this.hostEl = host
    this.shadow = shadow
    this.dockOpen = false

    shadow.innerHTML = `
      <style>${SHADOW_CSS}</style>
      <div class="rc-dock">
        <button type="button" class="rc-dock-pill" id="rc-dock-pill" title="展开 RedClipper">
          <span class="rc-dot"></span>
          <span class="rc-dock-brand">RedClipper</span>
          <span class="rc-dock-sub" id="rc-dock-sub">仅复制</span>
        </button>
        <div class="rc-dock-card" id="rc-dock-card">
          <div class="rc-dock-head">
            <span>RedClipper · 采集助手</span>
            <button type="button" class="rc-btn rc-icon-btn" id="rc-dock-close" title="收起">×</button>
          </div>
          <p class="rc-dock-hint" id="rc-dock-hint">点开任意笔记详情或博主主页，右上角会自动显示一键复制按钮。如需存库或接 AI，点设置按需开启。</p>
          <div class="rc-dock-recent" id="rc-dock-recent" hidden></div>
          <div class="rc-dock-foot">
            <button type="button" class="rc-btn" id="rc-dock-refresh" hidden>刷新同步</button>
            <button type="button" class="rc-btn rc-btn-primary" id="rc-dock-opt">设置与格式</button>
          </div>
        </div>
      </div>
    `
    document.body.appendChild(host)
    const pill = shadow.querySelector("#rc-dock-pill") as HTMLElement | null
    const card = shadow.querySelector("#rc-dock-card") as HTMLElement | null
    pill?.addEventListener("click", (e) => {
      e.stopPropagation()
      this.dockOpen = !this.dockOpen
      card?.classList.toggle("open", this.dockOpen)
      if (this.dockOpen) this.refreshCurrentState(true)
    })
    shadow.querySelector("#rc-dock-close")?.addEventListener("click", (e) => {
      e.stopPropagation()
      this.closeDockCard()
    })
    shadow.querySelector("#rc-dock-refresh")?.addEventListener("click", (e) => {
      e.stopPropagation()
      this.refreshCurrentState(true)
    })
    shadow.querySelector("#rc-dock-opt")?.addEventListener("click", (e) => {
      e.stopPropagation()
      this.closeDockCard()
      void chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" })
    })
    this.bindOutsideDismiss([
      {
        getTargets: () => [card, pill],
        onOutside: () => this.closeDockCard()
      }
    ])
    this.applyUsageModeUI(this.effectiveMode)
    void this.refreshDockState()
  }

  private findMountTarget(_kind: "note" | "creator"): { el: Element; mode: "before" | "append" | "floating" } | null {
    if (!document.body) return null
    return { el: document.body, mode: "floating" }
  }

  private unmount(): void {
    this.outsideAbort?.abort()
    this.outsideAbort = null
    if (this.statusTimer) {
      clearTimeout(this.statusTimer)
      this.statusTimer = null
    }
    this.dockOpen = false
    document.querySelectorAll(`[${HOST_ATTR}]`).forEach((el) => el.remove())
    this.hostEl = null
    this.shadow = null
    this.currentKey = ""
    this.currentMode = ""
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

    const copyTitle = kind === "note" ? "复制全部笔记字段" : "复制全部博主字段"
    const badgeLabel = kind === "note" ? "RedClipper · 笔记" : "RedClipper · 博主"

    shadow.innerHTML = `
      <style>${SHADOW_CSS}</style>
      <div class="rc-wrap ${anchor.mode === "floating" ? "floating" : ""}" title="${badgeLabel}">
        <div class="rc-left">
          <span class="rc-dot"></span>
          <span class="rc-title">${badgeLabel}</span>
          <span class="rc-lib" id="rc-lib-badge" hidden></span>
          <div class="rc-scope-wrap" hidden>
            <button type="button" class="rc-scope-btn" id="rc-scope-btn" title="选择归属分组" aria-label="归属分组">
              <span id="rc-scope-label">${shortScopeLabel(this.selectedScope)}</span>
              ${iconChevronDown(11)}
            </button>
            <div class="rc-menu rc-scope-menu" id="rc-scope-menu"></div>
          </div>
        </div>
        <div class="rc-actions">
          <button type="button" class="rc-btn rc-btn-primary" id="rc-save-btn" title="采集并存入本地对标库">
            ${iconBookmarkPlus(12)}
            <span>入对标库</span>
          </button>
          <div class="rc-split">
            <button type="button" class="rc-btn rc-split-main" id="rc-copy-btn" title="${copyTitle}">
              ${iconCopy(12)}
              <span>复制</span>
            </button>
            <button type="button" class="rc-btn rc-split-arrow" id="rc-menu-btn" aria-label="更多复制选项" title="切换导出格式或复制单个字段">
              ${iconChevronDown(11)}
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
            ${iconSettings(12)}
          </button>
          <button type="button" class="rc-btn rc-icon-btn" id="rc-min-btn" title="收起为迷你卡片" aria-label="收起">
            −
          </button>
        </div>
        <div class="rc-status" id="rc-status" role="status"></div>
      </div>
    `

    document.body.appendChild(host)

    this.renderScopeButtons()
    this.applyUsageModeUI(this.effectiveMode)
    this.bindEvents(kind)
    void this.refreshSyncState(kind, itemId)
  }

  private setStatus(msg: string, tone: "ok" | "err" | "" = ""): void {
    const el = this.shadow?.querySelector("#rc-status") as HTMLElement | null
    if (!el) return
    if (this.statusTimer) {
      clearTimeout(this.statusTimer)
      this.statusTimer = null
    }
    if (!msg) {
      el.className = "rc-status"
      el.innerHTML = ""
      return
    }
    const icon = tone === "ok" ? iconCheck(12) : tone === "err" ? iconAlertCircle(12) : iconLoader(12)
    el.className = `rc-status show ${tone}`
    el.innerHTML = `${icon}<span>${this.escapeHtml(msg)}</span>`
    if (tone) {
      this.statusTimer = setTimeout(() => {
        this.statusTimer = null
        this.setStatus("")
      }, tone === "ok" ? 2600 : 4500)
    }
  }

  private escapeHtml(s: string): string {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;")
  }

  private sanitizeHttpUrl(raw: string | undefined): string {
    const text = String(raw || "").trim()
    if (!text) return ""
    try {
      const parsed = new URL(text, location.origin)
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : ""
    } catch {
      return ""
    }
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
    const menuBtn = this.shadow.querySelector("#rc-menu-btn") as HTMLElement | null
    const scopeMenu = this.shadow.querySelector("#rc-scope-menu") as HTMLElement | null
    const scopeBtn = this.shadow.querySelector("#rc-scope-btn") as HTMLElement | null

    scopeBtn?.addEventListener("click", (e) => {
      e.stopPropagation()
      menu?.classList.remove("open")
      scopeMenu?.classList.toggle("open")
    })

    this.shadow.querySelector("#rc-opt-btn")?.addEventListener("click", (e) => {
      e.stopPropagation()
      void chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" })
    })

    const wrap = this.shadow.querySelector(".rc-wrap") as HTMLElement | null
    this.shadow.querySelector("#rc-min-btn")?.addEventListener("click", (e) => {
      e.stopPropagation()
      menu?.classList.remove("open")
      scopeMenu?.classList.remove("open")
      wrap?.classList.add("collapsed")
    })
    wrap?.addEventListener("click", () => {
      if (wrap.classList.contains("collapsed")) {
        wrap.classList.remove("collapsed")
      }
    })

    this.shadow.querySelector("#rc-save-btn")?.addEventListener("click", async (e) => {
      e.stopPropagation()
      if (this.busy) return
      this.setBusy(true)
      this.setStatus(kind === "note" ? "正在采集笔记数据…" : "正在采集博主数据…")
      try {
        const saveScope = !this.scopeManual && this.existsInLib ? "auto" : this.selectedScope
        const res = await executeSaveAction({ scope: saveScope })
        const verb = res.action === "added" ? "已新增入库" : "已更新入库"
        this.applyLibraryState(true, res.accountScope)
        const locTag = res.storage === "browser" ? "浏览器本地" : res.accountScope
        this.setStatus(`${verb}（${locTag}）`, "ok")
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

    menuBtn?.addEventListener("click", (e) => {
      e.stopPropagation()
      scopeMenu?.classList.remove("open")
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

    this.bindOutsideDismiss([
      {
        getTargets: () => [menu, menuBtn],
        onOutside: () => menu?.classList.remove("open")
      },
      {
        getTargets: () => [scopeMenu, scopeBtn],
        onOutside: () => scopeMenu?.classList.remove("open")
      }
    ])
  }
}

const barManager = new ActionBarManager()

function scheduleSync(immediate = false): void {
  if (immediate) {
    if (syncTimer) {
      clearTimeout(syncTimer)
      syncTimer = null
    }
    setTimeout(() => barManager.sync(), 60)
    return
  }
  if (syncTimer) return
  syncTimer = setTimeout(() => {
    syncTimer = null
    barManager.sync()
  }, 150)
}

function ensureBodyReadyAndSync(): void {
  if (document.body) {
    barManager.sync()
    return
  }
  const bodyObserver = new MutationObserver(() => {
    if (document.body) {
      bodyObserver.disconnect()
      scheduleSync(true)
    }
  })
  bodyObserver.observe(document.documentElement, { childList: true, subtree: false })
}

window.addEventListener("popstate", () => scheduleSync(true))
window.addEventListener("hashchange", () => scheduleSync(true))
window.addEventListener("focus", () => {
  barManager.sync()
  barManager.refreshCurrentState()
})
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    barManager.sync()
    barManager.refreshCurrentState()
  }
})
chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if (areaName !== "local") return
  if (changes.redclipper_last_sync || changes.redclipper_recent_clips || changes.redclipper_preferences) {
    barManager.refreshCurrentState(true)
  }
})
setInterval(() => {
  if (document.visibilityState === "visible" && location.href !== lastUrl) {
    lastUrl = location.href
    barManager.sync()
  }
}, 20000)

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => ensureBodyReadyAndSync(), { once: true })
} else {
  ensureBodyReadyAndSync()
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
