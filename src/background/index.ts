import {
  clearStandaloneStore,
  exportStandaloneSnapshot,
  getStandaloneSummary,
  lookupStandaloneItem,
  saveStandaloneCreator,
  saveStandaloneNote,
  setStandaloneScopes
} from "../shared/local-store"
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

export const NATIVE_HOST_NAME = "com.redclipper.host"
const LEGACY_NATIVE_HOST_NAME = "com.qingcheng.redclipper"
const UPDATE_ALARM_NAME = "redclipper-update-check"
const STORAGE_RECENT_KEY = "redclipper_recent_clips"
const STORAGE_SYNC_KEY = "redclipper_last_sync"
const STORAGE_UPDATE_KEY = "redclipper_latest_update"
const STORAGE_PENDING_UPGRADE_KEY = "redclipper_pending_update_target"
const STORAGE_GITHUB_REPO_KEY = "redclipper_github_repo"
const NATIVE_PORT_IDLE_MS = 25000
const NATIVE_REQ_TIMEOUT_MS = 15000

async function getConfiguredGithubRepo(): Promise<string | undefined> {
  const stored = await chrome.storage.local.get(STORAGE_GITHUB_REPO_KEY)
  const repo = typeof stored[STORAGE_GITHUB_REPO_KEY] === "string" ? stored[STORAGE_GITHUB_REPO_KEY].trim() : ""
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : undefined
}

async function syncPreferencesFromBridge(cfg?: BridgeConfig): Promise<void> {
  if (!cfg) return
  if (cfg.github_repo && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cfg.github_repo.trim())) {
    await chrome.storage.local.set({ [STORAGE_GITHUB_REPO_KEY]: cfg.github_repo.trim() })
  }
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
  private activeHostName = NATIVE_HOST_NAME
  private receivedAnyMessage = false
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

  private ensurePort(hostName = this.activeHostName): chrome.runtime.Port {
    if (this.port) return this.port
    this.receivedAnyMessage = false
    const port = chrome.runtime.connectNative(hostName)
    port.onMessage.addListener((raw: unknown) => {
      this.receivedAnyMessage = true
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
      const errMsg = chrome.runtime.lastError?.message || ""
      if (
        !this.receivedAnyMessage &&
        hostName === NATIVE_HOST_NAME &&
        /not found/i.test(errMsg) &&
        this.pending.size > 0
      ) {
        this.activeHostName = LEGACY_NATIVE_HOST_NAME
        this.port = null
        try {
          const fallbackPort = this.ensurePort(LEGACY_NATIVE_HOST_NAME)
          const pendingIds = [...this.fifo]
          // Re-send already queued calls via legacy alias without failing the caller.
          for (const pid of pendingIds) {
            const payload = this.pendingPayloadMap.get(pid)
            if (payload) fallbackPort.postMessage(payload)
          }
          return
        } catch {
          // Fall through to disconnect if legacy alias also fails
        }
      }
      this.pendingPayloadMap.clear()
      this.disconnect(errMsg)
    })
    this.port = port
    return port
  }

  private pendingPayloadMap = new Map<string, { id: string; action: string; payload: Record<string, unknown> }>()

  public call<T>(action: string, payload: Record<string, unknown>): Promise<BridgeResponse<T>> {
    if (typeof chrome.runtime.connectNative !== "function") {
      return sendNativeOneShot<T>(action, payload)
    }
    return new Promise((resolve) => {
      try {
        const port = this.ensurePort()
        const id = `rc-${++this.seq}`
        const reqBody = { id, action, payload }
        const timer = setTimeout(() => {
          this.pending.delete(id)
          this.pendingPayloadMap.delete(id)
          const idx = this.fifo.indexOf(id)
          if (idx >= 0) this.fifo.splice(idx, 1)
          resolve({ ok: false, error: "本机服务响应超时" })
        }, NATIVE_REQ_TIMEOUT_MS)
        this.pendingPayloadMap.set(id, reqBody)
        this.pending.set(id, {
          resolve: (res) => {
            this.pendingPayloadMap.delete(id)
            resolve(res as BridgeResponse<T>)
          },
          timer
        })
        this.fifo.push(id)
        this.bumpIdle()
        port.postMessage(reqBody)
      } catch (err) {
        this.pendingPayloadMap.clear()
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

function sendNativeOneShot<T>(
  action: string,
  payload: Record<string, unknown> = {},
  hostName = NATIVE_HOST_NAME
): Promise<BridgeResponse<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(hostName, { action, payload }, (resp: unknown) => {
        const lastErr = chrome.runtime.lastError
        if (lastErr) {
          if (hostName === NATIVE_HOST_NAME && /not found/i.test(lastErr.message || "")) {
            void sendNativeOneShot<T>(action, payload, LEGACY_NATIVE_HOST_NAME).then(resolve)
            return
          }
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
  const [res, standalone] = await Promise.all([
    sendNative<{
      host_version: string
      disk_version?: string
      extension_id: string
      config: BridgeConfig
      available_scopes?: string[]
      browser_install_dir?: string
      mode: "workbench" | "folder"
      db_path?: string
      notes_count: number
      creators_count: number
      recent?: RecentClipItem[]
    }>("ping", includeBrowserDirs ? { include_browser_dirs: true } : {}),
    getStandaloneSummary()
  ])
  if (!res.ok) {
    return {
      connected: false,
      standalone: true,
      availableScopes: standalone.scopes,
      notesCount: standalone.notesCount,
      creatorsCount: standalone.creatorsCount,
      standaloneNotesCount: standalone.notesCount,
      standaloneCreatorsCount: standalone.creatorsCount,
      recent: standalone.recent,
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
    standalone: false,
    hostVersion: res.data.host_version,
    diskVersion: res.data.disk_version || res.data.host_version,
    extensionId: res.data.extension_id,
    config: res.data.config,
    availableScopes: Array.isArray(res.data.available_scopes) ? res.data.available_scopes : undefined,
    browserInstallDir: res.data.browser_install_dir || undefined,
    mode: res.data.mode,
    dbPath: res.data.db_path || undefined,
    notesCount: res.data.notes_count,
    creatorsCount: res.data.creators_count,
    standaloneNotesCount: standalone.notesCount,
    standaloneCreatorsCount: standalone.creatorsCount,
    recent: Array.isArray(res.data.recent) ? res.data.recent : undefined
  }
}

async function publishSaveBroadcast(
  kind: "note" | "creator",
  id: string,
  scope: string,
  recent: RecentClipItem[]
): Promise<void> {
  await chrome.storage.local.set({
    [STORAGE_RECENT_KEY]: recent,
    [STORAGE_SYNC_KEY]: { ts: Date.now(), kind, id, scope }
  })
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
    const repo = await getConfiguredGithubRepo()
    const update = await checkGitHubUpdate(manifest.version, fetch, repo)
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
            if (res.ok) {
              sendResponse(res)
              return
            }
            const localLookup = await lookupStandaloneItem(message.kind, message.id, message.url)
            sendResponse({ ok: true, data: localLookup })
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
              const localOut = await saveStandaloneNote({
                record: message.record,
                accountScope: message.accountScope,
                isAdSample: message.isAdSample,
                brandName: message.brandName
              })
              localOut.storage = "browser"
              await publishSaveBroadcast("note", localOut.id, localOut.accountScope, localOut.recent)
              sendResponse({ ok: true, data: localOut })
              return
            }
            const recent = Array.isArray(res.data.recent)
              ? res.data.recent
              : await appendRecentClip({
                  kind: "note",
                  id: res.data.id,
                  title: message.record.title || "无标题笔记",
                  subtitle: message.record["user.nickname"] || "",
                  url: message.record.url,
                  accountScope: res.data.account_scope,
                  savedAt: new Date().toISOString()
                })
            await publishSaveBroadcast("note", res.data.id, res.data.account_scope, recent)
            const out: SaveClipResult = {
              kind: "note",
              id: res.data.id,
              action: res.data.action,
              accountScope: res.data.account_scope,
              dataDir: res.data.data_dir,
              rawPath: res.data.raw_path,
              storage: "bridge",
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
              const localOut = await saveStandaloneCreator({
                record: message.record,
                accountScope: message.accountScope
              })
              localOut.storage = "browser"
              await publishSaveBroadcast("creator", localOut.id, localOut.accountScope, localOut.recent)
              sendResponse({ ok: true, data: localOut })
              return
            }
            const recent = Array.isArray(res.data.recent)
              ? res.data.recent
              : await appendRecentClip({
                  kind: "creator",
                  id: res.data.id,
                  title: message.record.nickname || message.record.red_id || message.record.user_id,
                  subtitle: message.record.red_id || message.record.ip_location || "",
                  url: message.record.url,
                  accountScope: res.data.account_scope,
                  savedAt: new Date().toISOString()
                })
            await publishSaveBroadcast("creator", res.data.id, res.data.account_scope, recent)
            const out: SaveClipResult = {
              kind: "creator",
              id: res.data.id,
              action: res.data.action,
              accountScope: res.data.account_scope,
              dataDir: res.data.data_dir,
              rawPath: res.data.raw_path,
              storage: "bridge",
              recent
            }
            sendResponse({ ok: true, data: out })
            return
          }
          case "CHECK_UPDATE": {
            const repo = await getConfiguredGithubRepo()
            const update = await checkGitHubUpdate(message.currentVersion, fetch, repo)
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
            const [liveRes, stored, standalone] = await Promise.all([
              sendNative<RecentClipItem[]>("list_recent", { limit: 8 }),
              chrome.storage.local.get([STORAGE_RECENT_KEY, STORAGE_UPDATE_KEY]),
              getStandaloneSummary()
            ])
            let recent: RecentClipItem[]
            if (liveRes.ok && Array.isArray(liveRes.data)) {
              recent = liveRes.data
              await chrome.storage.local.set({ [STORAGE_RECENT_KEY]: recent })
            } else if (standalone.recent.length) {
              recent = standalone.recent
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
          case "SET_STANDALONE_SCOPES": {
            const savedScopes = await setStandaloneScopes(message.scopes)
            sendResponse({ ok: true, data: savedScopes })
            return
          }
          case "EXPORT_STANDALONE": {
            const exported = await exportStandaloneSnapshot()
            sendResponse({ ok: true, data: exported })
            return
          }
          case "CLEAR_STANDALONE": {
            await clearStandaloneStore()
            await chrome.storage.local.set({
              [STORAGE_RECENT_KEY]: [],
              [STORAGE_SYNC_KEY]: { ts: Date.now(), kind: "note", id: "", scope: "" }
            })
            sendResponse({ ok: true, data: true })
            return
          }
          case "SYNC_STANDALONE_TO_BRIDGE": {
            const snap = await exportStandaloneSnapshot()
            const notesPayload = snap.notes.map((n) => ({
              record: {
                note_id: n.note_id,
                url: n.url,
                type: n.type,
                title: n.title,
                content: n.content,
                tag_list: n.hashtags,
                liked_count: n.liked_count,
                collected_count: n.collected_count,
                comment_count: n.comment_count,
                share_count: n.share_count,
                create_time: n.published_at ? Date.parse(n.published_at) || null : null,
                "user.user_id": n.author_uid,
                "user.url": n.author_url,
                "user.nickname": n.author,
                image_count: n.image_count,
                note_cover: n.cover_url,
                image_urls: n.image_urls.join("\n"),
                duration: n.duration_sec,
                video_play_url: n.video_url,
                collected_at: n.collected_at ? Date.parse(n.collected_at) || Date.now() : Date.now()
              },
              account_scope: n.account_scope,
              ...(typeof n.is_ad_sample === "boolean" ? { is_ad_sample: n.is_ad_sample } : {}),
              ...(n.brand_name ? { brand_name: n.brand_name } : {})
            }))
            const creatorsPayload = snap.creators.map((c) => ({
              record: {
                user_id: c.platform_uid,
                url: c.profile_url,
                pgy_url: c.pgy_url,
                nickname: c.name,
                avatar: c.cover_url,
                red_id: c.xhs_id,
                fans_count: c.fans_count,
                gender: c.gender,
                desc: c.bio,
                interaction_count: c.likes_saves_count,
                follows_count: c.following_count,
                ip_location: c.ip_location,
                collected_at: c.captured_at ? Date.parse(c.captured_at) || Date.now() : Date.now()
              },
              account_scope: c.account_scope
            }))
            const syncRes = await sendNative<{
              synced_notes: number
              synced_creators: number
              recent?: RecentClipItem[]
            }>("import_batch", { notes: notesPayload, creators: creatorsPayload })
            if (!syncRes.ok) {
              sendResponse(syncRes)
              return
            }
            await clearStandaloneStore()
            if (Array.isArray(syncRes.data.recent)) {
              await chrome.storage.local.set({
                [STORAGE_RECENT_KEY]: syncRes.data.recent,
                [STORAGE_SYNC_KEY]: { ts: Date.now(), kind: "note", id: "batch", scope: "auto" }
              })
            }
            sendResponse({ ok: true, data: syncRes.data })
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
