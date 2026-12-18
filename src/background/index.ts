import type {
  ApplyUpdateResult,
  BackgroundRequest,
  BridgeResponse,
  SaveClipResult
} from "../shared/messages"
import { applyBridgeConfigToPreferences, loadPreferences, savePreferences } from "../shared/prefs"
import type {
  BridgeConfig,
  LookupItemResult,
  NativeBridgeStatus,
  RecentClipItem,
  UpdateInfo
} from "../shared/types"
import { checkGitHubUpdate } from "../shared/updater"

export const NATIVE_HOST_NAME = "com.qingcheng.redclipper"
const UPDATE_ALARM_NAME = "redclipper-update-check"
const STORAGE_RECENT_KEY = "redclipper_recent_clips"
const STORAGE_SYNC_KEY = "redclipper_last_sync"
const STORAGE_UPDATE_KEY = "redclipper_latest_update"
const STORAGE_PENDING_UPGRADE_KEY = "redclipper_pending_update_target"
const NATIVE_PORT_IDLE_MS = 25000
const NATIVE_REQ_TIMEOUT_MS = 15000

async function syncPreferencesFromBridge(cfg?: BridgeConfig): Promise<void> {
  if (!cfg) return
  const prefs = await loadPreferences()
  const next = applyBridgeConfigToPreferences(prefs, cfg)
  if (JSON.stringify(prefs) !== JSON.stringify(next)) {
    await savePreferences(next)
  }
}

interface PendingPortCall {
  resolve: (res: BridgeResponse<unknown>) => void
  timer: ReturnType<typeof setTimeout>
}

class NativePortClient {
  private port: chrome.runtime.Port | null = null
  private pending = new Map<string, PendingPortCall>()
  private fifo: string[] = []
  private seq = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null

  private bumpIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0) this.disconnect()
    }, NATIVE_PORT_IDLE_MS)
  }

  private disconnect(errMsg?: string): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    const p = this.port
    this.port = null
    if (p) {
      try {
        p.disconnect()
      } catch {
        // ignore
      }
    }
    if (this.pending.size > 0) {
      const msg = errMsg || "本机服务连接已断开"
      for (const [, call] of this.pending) {
        clearTimeout(call.timer)
        call.resolve({ ok: false, error: msg })
      }
      this.pending.clear()
      this.fifo = []
    }
  }

  private ensurePort(): chrome.runtime.Port {
    if (this.port) return this.port
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME)
    port.onMessage.addListener((raw: unknown) => {
      this.bumpIdle()
      if (!raw || typeof raw !== "object") return
      const resp = raw as Record<string, unknown>
      const rid = typeof resp.id === "string" ? resp.id : this.fifo.shift() || ""
      if (!rid) return
      const idx = this.fifo.indexOf(rid)
      if (idx >= 0) this.fifo.splice(idx, 1)
      const call = this.pending.get(rid)
      if (!call) return
      clearTimeout(call.timer)
      this.pending.delete(rid)
      call.resolve(resp as unknown as BridgeResponse<unknown>)
    })
    port.onDisconnect.addListener(() => {
      const errMsg = chrome.runtime.lastError?.message
      this.disconnect(errMsg)
    })
    this.port = port
    return port
  }

  public call<T>(action: string, payload: Record<string, unknown>): Promise<BridgeResponse<T>> {
    if (typeof chrome.runtime.connectNative !== "function") {
      return sendNativeOneShot<T>(action, payload)
    }
    return new Promise((resolve) => {
      try {
        const port = this.ensurePort()
        const id = `rc-${++this.seq}`
        const timer = setTimeout(() => {
          this.pending.delete(id)
          const idx = this.fifo.indexOf(id)
          if (idx >= 0) this.fifo.splice(idx, 1)
          resolve({ ok: false, error: "本机服务响应超时" })
        }, NATIVE_REQ_TIMEOUT_MS)
        this.pending.set(id, {
          resolve: (res) => resolve(res as BridgeResponse<T>),
          timer
        })
        this.fifo.push(id)
        this.bumpIdle()
        port.postMessage({ id, action, payload })
      } catch (err) {
        this.disconnect()
        resolve({
          ok: false,
          error: err instanceof Error ? err.message : "调用本机服务失败",
          installHint: "请在终端运行安装包内 host/install.sh 注册本机服务"
        })
      }
    })
  }
}

const nativeClient = new NativePortClient()

function sendNativeOneShot<T>(action: string, payload: Record<string, unknown> = {}): Promise<BridgeResponse<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { action, payload }, (resp: unknown) => {
        const lastErr = chrome.runtime.lastError
        if (lastErr) {
          resolve({
            ok: false,
            error: lastErr.message || "未连接到本机服务",
            installHint: "请在终端运行安装包内 host/install.sh 注册本机服务"
          })
          return
        }
        if (!resp || typeof resp !== "object") {
          resolve({ ok: false, error: "本机服务返回格式异常" })
          return
        }
        resolve(resp as BridgeResponse<T>)
      })
    } catch (err) {
      resolve({
        ok: false,
        error: err instanceof Error ? err.message : "调用本机服务失败",
        installHint: "请在终端运行安装包内 host/install.sh 注册本机服务"
      })
    }
  })
}

function sendNative<T>(action: string, payload: Record<string, unknown> = {}): Promise<BridgeResponse<T>> {
  return nativeClient.call<T>(action, payload)
}

async function getBridgeStatus(includeBrowserDirs = false): Promise<NativeBridgeStatus> {
  const res = await sendNative<{
    host_version: string
    disk_version?: string
    extension_id: string
    config: BridgeConfig
    available_scopes?: string[]
    browser_install_dir?: string
    mode: "workbench" | "folder"
    notes_count: number
    creators_count: number
    recent?: RecentClipItem[]
  }>("ping", includeBrowserDirs ? { include_browser_dirs: true } : {})
  if (!res.ok) {
    return {
      connected: false,
      error: res.error,
      installHint: res.installHint
    }
  }
  await syncPreferencesFromBridge(res.data.config)
  if (Array.isArray(res.data.recent)) {
    await chrome.storage.local.set({ [STORAGE_RECENT_KEY]: res.data.recent })
  }
  return {
    connected: true,
    hostVersion: res.data.host_version,
    diskVersion: res.data.disk_version || res.data.host_version,
    extensionId: res.data.extension_id,
    config: res.data.config,
    availableScopes: Array.isArray(res.data.available_scopes) ? res.data.available_scopes : undefined,
    browserInstallDir: res.data.browser_install_dir || undefined,
    mode: res.data.mode,
    notesCount: res.data.notes_count,
    creatorsCount: res.data.creators_count,
    recent: Array.isArray(res.data.recent) ? res.data.recent : undefined
  }
}

async function appendRecentClip(item: RecentClipItem): Promise<RecentClipItem[]> {
  const stored = await chrome.storage.local.get(STORAGE_RECENT_KEY)
  const current = Array.isArray(stored[STORAGE_RECENT_KEY])
    ? (stored[STORAGE_RECENT_KEY] as RecentClipItem[])
    : []
  const deduped = [item, ...current.filter((x) => !(x.kind === item.kind && x.id === item.id))].slice(0, 12)
  await chrome.storage.local.set({ [STORAGE_RECENT_KEY]: deduped })
  return deduped
}

async function runPeriodicUpdateCheck(): Promise<UpdateInfo | undefined> {
  const manifest = chrome.runtime.getManifest()
  try {
    const update = await checkGitHubUpdate(manifest.version)
    if (update) {
      await chrome.storage.local.set({ [STORAGE_UPDATE_KEY]: update })
      await chrome.action.setBadgeText({ text: "NEW" })
      await chrome.action.setBadgeBackgroundColor({ color: "#E8354D" })
    } else {
      await chrome.storage.local.remove(STORAGE_UPDATE_KEY)
      await chrome.action.setBadgeText({ text: "" })
    }
    return update
  } catch {
    return undefined
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(UPDATE_ALARM_NAME, { periodInMinutes: 720 })
  void runPeriodicUpdateCheck()
})

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(UPDATE_ALARM_NAME, { periodInMinutes: 720 })
  void runPeriodicUpdateCheck()
})

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_ALARM_NAME) {
    void runPeriodicUpdateCheck()
  }
})

chrome.runtime.onMessage.addListener(
  (message: BackgroundRequest, _sender, sendResponse: (res: unknown) => void) => {
    void (async () => {
      try {
        switch (message.type) {
          case "BRIDGE_STATUS": {
            const status = await getBridgeStatus(Boolean(message.includeBrowserDirs))
            sendResponse({ ok: true, data: status })
            return
          }
          case "BRIDGE_GET_CONFIG": {
            const res = await sendNative<BridgeConfig>("get_config")
            if (res.ok) {
              await syncPreferencesFromBridge(res.data)
            }
            sendResponse(res)
            return
          }
          case "BRIDGE_SET_CONFIG": {
            const res = await sendNative<BridgeConfig>("set_config", { patch: message.patch })
            if (res.ok) {
              await syncPreferencesFromBridge(res.data)
            }
            sendResponse(res)
            return
          }
          case "LOOKUP_ITEM": {
            const res = await sendNative<LookupItemResult>("lookup_item", {
              kind: message.kind,
              id: message.id,
              url: message.url || ""
            })
            sendResponse(res)
            return
          }
          case "SAVE_NOTE": {
            const notePayload: Record<string, unknown> = {
              record: message.record,
              account_scope: message.accountScope
            }
            if (typeof message.isAdSample === "boolean") {
              notePayload.is_ad_sample = message.isAdSample
            }
            if (typeof message.brandName === "string") {
              notePayload.brand_name = message.brandName
            }
            const res = await sendNative<{
              id: string
              action: "added" | "updated"
              account_scope: string
              data_dir: string
              raw_path?: string
              recent?: RecentClipItem[]
            }>("save_note", notePayload)
            if (!res.ok) {
              sendResponse(res)
              return
            }
            let recent: RecentClipItem[]
            if (Array.isArray(res.data.recent)) {
              recent = res.data.recent
              await chrome.storage.local.set({
                [STORAGE_RECENT_KEY]: recent,
                [STORAGE_SYNC_KEY]: { ts: Date.now(), kind: "note", id: res.data.id, scope: res.data.account_scope }
              })
            } else {
              recent = await appendRecentClip({
                kind: "note",
                id: res.data.id,
                title: message.record.title || "无标题笔记",
                subtitle: message.record["user.nickname"] || "",
                url: message.record.url,
                accountScope: res.data.account_scope,
                savedAt: new Date().toISOString()
              })
              await chrome.storage.local.set({
                [STORAGE_SYNC_KEY]: { ts: Date.now(), kind: "note", id: res.data.id, scope: res.data.account_scope }
              })
            }
            const out: SaveClipResult = {
              kind: "note",
              id: res.data.id,
              action: res.data.action,
              accountScope: res.data.account_scope,
              dataDir: res.data.data_dir,
              rawPath: res.data.raw_path,
              recent
            }
            sendResponse({ ok: true, data: out })
            return
          }
          case "SAVE_CREATOR": {
            const res = await sendNative<{
              id: string
              action: "added" | "updated"
              account_scope: string
              data_dir: string
              raw_path?: string
              recent?: RecentClipItem[]
            }>("save_creator", {
              record: message.record,
              account_scope: message.accountScope
            })
            if (!res.ok) {
              sendResponse(res)
              return
            }
            let recent: RecentClipItem[]
            if (Array.isArray(res.data.recent)) {
              recent = res.data.recent
              await chrome.storage.local.set({
                [STORAGE_RECENT_KEY]: recent,
                [STORAGE_SYNC_KEY]: { ts: Date.now(), kind: "creator", id: res.data.id, scope: res.data.account_scope }
              })
            } else {
              recent = await appendRecentClip({
                kind: "creator",
                id: res.data.id,
                title: message.record.nickname || message.record.red_id || message.record.user_id,
                subtitle: message.record.red_id || message.record.ip_location || "",
                url: message.record.url,
                accountScope: res.data.account_scope,
                savedAt: new Date().toISOString()
              })
              await chrome.storage.local.set({
                [STORAGE_SYNC_KEY]: { ts: Date.now(), kind: "creator", id: res.data.id, scope: res.data.account_scope }
              })
            }
            const out: SaveClipResult = {
              kind: "creator",
              id: res.data.id,
              action: res.data.action,
              accountScope: res.data.account_scope,
              dataDir: res.data.data_dir,
              rawPath: res.data.raw_path,
              recent
            }
            sendResponse({ ok: true, data: out })
            return
          }
          case "CHECK_UPDATE": {
            const update = await checkGitHubUpdate(message.currentVersion)
            if (update) {
              await chrome.storage.local.set({ [STORAGE_UPDATE_KEY]: update })
              await chrome.action.setBadgeText({ text: "NEW" })
            } else {
              await chrome.storage.local.remove(STORAGE_UPDATE_KEY)
              await chrome.action.setBadgeText({ text: "" })
            }
            sendResponse({ ok: true, data: update || null })
            return
          }
          case "APPLY_UPDATE": {
            const res = await sendNative<{ version: string; install_dir: string }>("apply_update", {
              version: message.update.version,
              download_url: message.update.downloadUrl,
              sha256_url: message.update.sha256Url || ""
            })
            if (!res.ok) {
              sendResponse(res)
              return
            }
            await chrome.storage.local.set({ [STORAGE_PENDING_UPGRADE_KEY]: res.data.version })
            await chrome.storage.local.remove(STORAGE_UPDATE_KEY)
            await chrome.action.setBadgeText({ text: "" })
            const result: ApplyUpdateResult = {
              version: res.data.version,
              installDir: res.data.install_dir,
              reloading: true
            }
            sendResponse({ ok: true, data: result })
            setTimeout(() => chrome.runtime.reload(), 350)
            return
          }
          case "RELOAD_EXTENSION": {
            sendResponse({ ok: true, data: true })
            setTimeout(() => chrome.runtime.reload(), 150)
            return
          }
          case "GET_RECENT_CLIPS": {
            const [liveRes, stored] = await Promise.all([
              sendNative<RecentClipItem[]>("list_recent", { limit: 8 }),
              chrome.storage.local.get([STORAGE_RECENT_KEY, STORAGE_UPDATE_KEY])
            ])
            let recent: RecentClipItem[]
            if (liveRes.ok && Array.isArray(liveRes.data)) {
              recent = liveRes.data
              await chrome.storage.local.set({ [STORAGE_RECENT_KEY]: recent })
            } else {
              recent = Array.isArray(stored[STORAGE_RECENT_KEY]) ? stored[STORAGE_RECENT_KEY] : []
            }
            sendResponse({
              ok: true,
              data: {
                recent,
                update: stored[STORAGE_UPDATE_KEY] || null
              }
            })
            return
          }
          case "OPEN_OPTIONS": {
            await chrome.runtime.openOptionsPage()
            sendResponse({ ok: true, data: true })
            return
          }
        }
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : "处理失败"
        })
      }
    })()
    return true
  }
)
