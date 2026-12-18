import type {
  ApplyUpdateResult,
  BackgroundRequest,
  BridgeResponse,
  SaveClipResult
} from "../shared/messages"
import type {
  BridgeConfig,
  NativeBridgeStatus,
  RecentClipItem,
  UpdateInfo
} from "../shared/types"
import { checkGitHubUpdate } from "../shared/updater"

export const NATIVE_HOST_NAME = "com.qingcheng.redclipper"
const UPDATE_ALARM_NAME = "redclipper-update-check"
const STORAGE_RECENT_KEY = "redclipper_recent_clips"
const STORAGE_UPDATE_KEY = "redclipper_latest_update"

function sendNative<T>(action: string, payload: Record<string, unknown> = {}): Promise<BridgeResponse<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { action, payload }, (resp: unknown) => {
        const lastErr = chrome.runtime.lastError
        if (lastErr) {
          resolve({
            ok: false,
            error: lastErr.message || "未连接到本机桥接程序",
            installHint: "请在终端运行安装包内 host/install.sh 注册本机桥接"
          })
          return
        }
        if (!resp || typeof resp !== "object") {
          resolve({ ok: false, error: "本机桥接返回格式异常" })
          return
        }
        resolve(resp as BridgeResponse<T>)
      })
    } catch (err) {
      resolve({
        ok: false,
        error: err instanceof Error ? err.message : "调用本机桥接失败",
        installHint: "请在终端运行安装包内 host/install.sh 注册本机桥接"
      })
    }
  })
}

async function getBridgeStatus(): Promise<NativeBridgeStatus> {
  const res = await sendNative<{
    host_version: string
    extension_id: string
    config: BridgeConfig
    mode: "workbench" | "folder"
    notes_count: number
    creators_count: number
  }>("ping")
  if (!res.ok) {
    return {
      connected: false,
      error: res.error,
      installHint: res.installHint
    }
  }
  return {
    connected: true,
    hostVersion: res.data.host_version,
    extensionId: res.data.extension_id,
    config: res.data.config,
    mode: res.data.mode,
    notesCount: res.data.notes_count,
    creatorsCount: res.data.creators_count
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
            const status = await getBridgeStatus()
            sendResponse({ ok: true, data: status })
            return
          }
          case "BRIDGE_GET_CONFIG": {
            const res = await sendNative<BridgeConfig>("get_config")
            sendResponse(res)
            return
          }
          case "BRIDGE_SET_CONFIG": {
            const res = await sendNative<BridgeConfig>("set_config", { patch: message.patch })
            sendResponse(res)
            return
          }
          case "SAVE_NOTE": {
            const res = await sendNative<{
              id: string
              action: "added" | "updated"
              account_scope: string
              data_dir: string
              raw_path?: string
            }>("save_note", {
              record: message.record,
              account_scope: message.accountScope,
              is_ad_sample: Boolean(message.isAdSample),
              brand_name: message.brandName || ""
            })
            if (!res.ok) {
              sendResponse(res)
              return
            }
            const recent = await appendRecentClip({
              kind: "note",
              id: res.data.id,
              title: message.record.title || "无标题笔记",
              subtitle: message.record["user.nickname"] || "",
              url: message.record.url,
              accountScope: res.data.account_scope,
              savedAt: new Date().toISOString()
            })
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
            }>("save_creator", {
              record: message.record,
              account_scope: message.accountScope
            })
            if (!res.ok) {
              sendResponse(res)
              return
            }
            const recent = await appendRecentClip({
              kind: "creator",
              id: res.data.id,
              title: message.record.nickname || message.record.red_id || message.record.user_id,
              subtitle: message.record.red_id || message.record.ip_location || "",
              url: message.record.url,
              accountScope: res.data.account_scope,
              savedAt: new Date().toISOString()
            })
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
          case "FETCH_TEXT": {
            const r = await fetch(message.url)
            if (!r.ok) {
              sendResponse({ ok: false, error: `请求失败 (${r.status})` })
              return
            }
            sendResponse({ ok: true, data: await r.text() })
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
          case "GET_RECENT_CLIPS": {
            const stored = await chrome.storage.local.get([STORAGE_RECENT_KEY, STORAGE_UPDATE_KEY])
            sendResponse({
              ok: true,
              data: {
                recent: Array.isArray(stored[STORAGE_RECENT_KEY]) ? stored[STORAGE_RECENT_KEY] : [],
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
