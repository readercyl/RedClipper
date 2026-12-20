import {
  AGENT_SKILL_MARKDOWN,
  type AgentPromptScenario,
  buildAgentPrompt,
  buildInstallCommand
} from "../shared/agent-prompts"
import { BLOGGER_COLUMNS, DEFAULT_COPY_PREFS, NOTE_COLUMNS } from "../shared/fields"
import type { ApplyUpdateResult, BridgeResponse } from "../shared/messages"
import { loadPreferences, savePreferences } from "../shared/prefs"
import { compareVersions } from "../shared/semver"
import type {
  AccountScopeChoice,
  BridgeConfig,
  ColumnDef,
  ContentTopicMode,
  CopyFormat,
  DurationFormatMode,
  ExtensionPreferences,
  NativeBridgeStatus,
  NumberFormatMode,
  UpdateInfo
} from "../shared/types"

const STORAGE_PENDING_UPGRADE_KEY = "redclipper_pending_update_target"

const el = <T extends HTMLElement>(sel: string): T => {
  const node = document.querySelector<T>(sel)
  if (!node) throw new Error(`Missing element: ${sel}`)
  return node
}

let currentPrefs: ExtensionPreferences
let pendingUpdate: UpdateInfo | null = null
let bridgeConnected = false
let detectedBrowserDir = ""
let currentDataMode: "workbench" | "folder" = "folder"
let currentScopes: string[] = ["默认分组"]
let activeAgentScenario: AgentPromptScenario = "library"

function parseCustomScopesInput(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[,，\n]+/)) {
    const clean = part.trim().slice(0, 40)
    if (!clean || clean === "auto" || clean === "自动" || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= 12) break
  }
  return out
}

function updateAgentPromptPreview(): void {
  const preview = el<HTMLTextAreaElement>("#agent-prompt-preview")
  const dataDirVal = el<HTMLInputElement>("#data-dir").value.trim()
  const rawDirVal = el<HTMLInputElement>("#raw-dir").value.trim()
  const installDirVal = el<HTMLInputElement>("#install-dir").value.trim() || detectedBrowserDir
  const githubRepoVal = el<HTMLInputElement>("#github-repo").value.trim()
  const customInput = el<HTMLInputElement>("#custom-scopes").value.trim()
  const previewScopes = customInput ? parseCustomScopesInput(customInput) : currentScopes

  preview.value = buildAgentPrompt(activeAgentScenario, {
    connected: bridgeConnected,
    mode: currentDataMode,
    dataDir: dataDirVal || undefined,
    rawDir: rawDirVal || undefined,
    installDir: installDirVal || undefined,
    scopes: previewScopes,
    githubRepo: githubRepoVal || undefined
  })
}

function renderScopeOptions(scopes: string[], selected: string): void {
  const select = el<HTMLSelectElement>("#default-scope")
  const list = scopes.length ? scopes : ["默认分组"]
  select.innerHTML = [
    `<option value="auto">自动判断（推荐）</option>`,
    ...list.map((sc) => `<option value="${sc.replace(/"/g, "&quot;")}">${sc.replace(/</g, "&lt;")}</option>`)
  ].join("")
  select.value = selected && (selected === "auto" || list.includes(selected)) ? selected : "auto"
}

function setStatus(selector: string, msg: string, tone: "ok" | "err" | "" = ""): void {
  const target = el(selector)
  target.textContent = msg
  target.className = `inline-status${tone ? ` ${tone}` : ""}`
}

function renderFieldsGrid<T>(
  containerSel: string,
  columns: ColumnDef<T>[],
  selected: string[]
): void {
  const container = el(containerSel)
  const selectedSet = new Set(selected)
  container.innerHTML = columns
    .map(
      (col) => `
      <label class="field-chk" title="${(col.tooltip || col.category).replace(/"/g, "&quot;")}">
        <input type="checkbox" value="${col.key}" ${selectedSet.has(col.key) ? "checked" : ""} />
        <span>${col.name}</span>
      </label>
    `
    )
    .join("")
}

function readCheckedKeys(containerSel: string): string[] {
  return Array.from(document.querySelectorAll<HTMLInputElement>(`${containerSel} input:checked`)).map(
    (input) => input.value
  )
}

async function refreshBridge(): Promise<NativeBridgeStatus | null> {
  setStatus("#bridge-status", "正在检查连接…")
  const res = (await chrome.runtime.sendMessage({
    type: "BRIDGE_STATUS",
    includeBrowserDirs: true
  })) as BridgeResponse<NativeBridgeStatus>

  const badge = el("#bridge-badge")
  const guide = el("#install-guide")
  const installLine = el("#install-dir-line")
  const alignBtn = el<HTMLButtonElement>("#align-browser-dir")
  const reloadBtn = el<HTMLButtonElement>("#reload-extension")
  const runningVer = chrome.runtime.getManifest().version

  if (res?.ok && res.data.connected && res.data.config) {
    bridgeConnected = true
    guide.hidden = true
    const cfg = res.data.config
    currentPrefs = await loadPreferences()
    applyCopyPrefsToForm(currentPrefs)
    currentDataMode = res.data.mode || "folder"
    const availScopes = res.data.availableScopes?.length ? res.data.availableScopes : ["默认分组"]
    currentScopes = availScopes
    renderScopeOptions(availScopes, cfg.default_scope || currentPrefs.defaultScope)
    const customScopesEl = el<HTMLInputElement>("#custom-scopes")
    customScopesEl.value = Array.isArray(cfg.available_scopes) ? cfg.available_scopes.join(", ") : ""
    const scopeHint = el("#scope-mode-hint")
    if (currentDataMode === "workbench") {
      scopeHint.textContent = `当前已对接工作台，默认分组为 ${availScopes.join(" / ")}（可按需在此追加自定义分组）。`
      scopeHint.hidden = false
    } else {
      scopeHint.hidden = true
    }
    const modeName = currentDataMode === "workbench" ? "已连接工作台" : "已连本地对标库"
    badge.textContent = `${modeName} · 笔记 ${res.data.notesCount ?? 0} / 博主 ${res.data.creatorsCount ?? 0}`
    el<HTMLInputElement>("#data-dir").value = cfg.data_dir || ""
    el<HTMLInputElement>("#install-dir").value = cfg.install_dir || ""
    el<HTMLInputElement>("#raw-dir").value = cfg.raw_dir || ""
    el<HTMLInputElement>("#github-repo").value = cfg.github_repo || "readercyl/RedClipper"
    el<HTMLInputElement>("#save-raw").checked = cfg.save_raw !== false
    detectedBrowserDir = res.data.browserInstallDir || ""
    el("#install-cmd").textContent = buildInstallCommand(cfg.install_dir || detectedBrowserDir)
    if (detectedBrowserDir && cfg.install_dir !== detectedBrowserDir) {
      alignBtn.hidden = false
      installLine.textContent = "当前保存的扩展目录与浏览器加载位置不一致，建议点上方「一键对齐扩展目录」。"
    } else {
      alignBtn.hidden = true
      installLine.textContent = "点击下方按钮检查更新；发现新版本后可一键升级并重载扩展。"
    }
    if (res.data.diskVersion && compareVersions(res.data.diskVersion, runningVer) > 0) {
      reloadBtn.textContent = `立即重载启用 v${res.data.diskVersion}`
      reloadBtn.hidden = false
      if (!el("#update-status").textContent) {
        setStatus(
          "#update-status",
          `检测到本地已准备好 v${res.data.diskVersion}，点「立即重载扩展」即可生效`,
          "ok"
        )
      }
    } else {
      reloadBtn.hidden = true
    }
    updateAgentPromptPreview()
    setStatus("#bridge-status", "连接正常", "ok")
    return res.data
  } else {
    bridgeConnected = false
    detectedBrowserDir = ""
    currentDataMode = "folder"
    currentScopes = ["默认分组"]
    el("#scope-mode-hint").hidden = true
    alignBtn.hidden = true
    reloadBtn.hidden = true
    badge.textContent = "未连接本机服务"
    guide.hidden = false
    updateAgentPromptPreview()
    const errMsg = res && !res.ok ? res.error : res?.data?.error || "未安装本机连接服务"
    setStatus("#bridge-status", errMsg, "err")
    return null
  }
}

function applyCopyPrefsToForm(prefs: ExtensionPreferences): void {
  el<HTMLSelectElement>("#default-scope").value = prefs.defaultScope
  el<HTMLSelectElement>("#copy-format").value = prefs.copy.format
  el<HTMLSelectElement>("#topic-mode").value = prefs.copy.contentTopicMode
  el<HTMLSelectElement>("#number-mode").value = prefs.copy.numberMode
  el<HTMLSelectElement>("#duration-mode").value = prefs.copy.durationMode
  el<HTMLInputElement>("#skip-header").checked = prefs.copy.skipHeader
  el<HTMLInputElement>("#json-raw").checked = prefs.copy.jsonUseRawValue
  renderFieldsGrid("#note-fields-grid", NOTE_COLUMNS, prefs.copy.noteFields)
  renderFieldsGrid("#blogger-fields-grid", BLOGGER_COLUMNS, prefs.copy.bloggerFields)
  el("#note-count").textContent = String(NOTE_COLUMNS.length)
  el("#blogger-count").textContent = String(BLOGGER_COLUMNS.length)
}

async function init(): Promise<void> {
  const version = chrome.runtime.getManifest().version
  el("#rail-version").textContent = version
  el("#current-version").textContent = version

  currentPrefs = await loadPreferences()
  applyCopyPrefsToForm(currentPrefs)

  const pendingStore = await chrome.storage.local.get(STORAGE_PENDING_UPGRADE_KEY)
  const pendingTarget = typeof pendingStore[STORAGE_PENDING_UPGRADE_KEY] === "string"
    ? pendingStore[STORAGE_PENDING_UPGRADE_KEY]
    : ""
  if (pendingTarget) {
    await chrome.storage.local.remove(STORAGE_PENDING_UPGRADE_KEY)
  }

  const bridgeStatus = await refreshBridge()

  if (pendingTarget) {
    if (compareVersions(version, pendingTarget) >= 0) {
      setStatus("#update-status", `已成功升级并重载至 v${version}`, "ok")
    } else if (bridgeStatus?.diskVersion && compareVersions(bridgeStatus.diskVersion, pendingTarget) >= 0) {
      setStatus(
        "#update-status",
        `磁盘文件已更新到 v${bridgeStatus.diskVersion}，但当前加载目录位置不一致，请点上方「一键对齐扩展目录」。`,
        "err"
      )
    } else {
      setStatus("#update-status", `扩展已重载，当前运行版本 v${version}`, "")
    }
  }

  el("#copy-install-cmd").addEventListener("click", async () => {
    const cmd = el("#install-cmd").textContent || ""
    await navigator.clipboard.writeText(cmd)
    setStatus("#bridge-status", "安装命令已复制", "ok")
  })

  for (const inputSel of ["#data-dir", "#raw-dir", "#install-dir", "#github-repo"]) {
    el(inputSel).addEventListener("input", () => updateAgentPromptPreview())
  }
  el("#custom-scopes").addEventListener("input", () => {
    const rawCustom = el<HTMLInputElement>("#custom-scopes").value.trim()
    const liveScopes = rawCustom ? parseCustomScopesInput(rawCustom) : currentScopes
    renderScopeOptions(liveScopes, el<HTMLSelectElement>("#default-scope").value)
    updateAgentPromptPreview()
  })

  document.querySelectorAll<HTMLButtonElement>(".agent-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = (btn.dataset.atab || "library") as AgentPromptScenario
      activeAgentScenario = target
      document.querySelectorAll<HTMLButtonElement>(".agent-tab-btn").forEach((b) => {
        b.classList.toggle("active", b === btn)
      })
      updateAgentPromptPreview()
    })
  })

  el("#copy-agent-prompt").addEventListener("click", async () => {
    const text = el<HTMLTextAreaElement>("#agent-prompt-preview").value
    await navigator.clipboard.writeText(text)
    setStatus("#agent-status", "已复制接入提示词，可直接发给你的 AI", "ok")
  })

  el("#copy-agent-skill").addEventListener("click", async () => {
    await navigator.clipboard.writeText(AGENT_SKILL_MARKDOWN)
    setStatus("#agent-status", "已复制通用 SKILL.md 全文", "ok")
  })

  el("#copy-cli-install").addEventListener("click", async () => {
    const installDirVal = el<HTMLInputElement>("#install-dir").value.trim() || detectedBrowserDir
    await navigator.clipboard.writeText(buildInstallCommand(installDirVal))
    setStatus("#agent-status", "已复制安装命令", "ok")
  })

  el("#recheck-bridge").addEventListener("click", () => {
    void refreshBridge()
  })

  el("#align-browser-dir").addEventListener("click", async () => {
    if (!detectedBrowserDir) return
    setStatus("#bridge-status", "正在对齐扩展目录…")
    const res = (await chrome.runtime.sendMessage({
      type: "BRIDGE_SET_CONFIG",
      patch: { install_dir: detectedBrowserDir }
    })) as BridgeResponse<BridgeConfig>
    if (!res?.ok) {
      setStatus("#bridge-status", res?.error || "对齐失败", "err")
      return
    }
    await refreshBridge()
    setStatus("#bridge-status", "已对齐扩展目录", "ok")
  })

  el("#save-bridge-config").addEventListener("click", async () => {
    const defaultScope = el<HTMLSelectElement>("#default-scope").value as AccountScopeChoice
    currentPrefs = await savePreferences({
      ...currentPrefs,
      defaultScope,
      autoFetchBloggerForNote: false
    })

    if (!bridgeConnected) {
      setStatus("#bridge-status", "已保存扩展设置；连接本机服务后可保存本地目录", "ok")
      return
    }
    const customScopes = parseCustomScopesInput(el<HTMLInputElement>("#custom-scopes").value)
    const patch: Partial<BridgeConfig> = {
      data_dir: el<HTMLInputElement>("#data-dir").value.trim(),
      install_dir: el<HTMLInputElement>("#install-dir").value.trim(),
      raw_dir: el<HTMLInputElement>("#raw-dir").value.trim(),
      github_repo: el<HTMLInputElement>("#github-repo").value.trim() || "readercyl/RedClipper",
      available_scopes: customScopes,
      save_raw: el<HTMLInputElement>("#save-raw").checked,
      default_scope: defaultScope,
      preferences: {
        autoFetchBloggerForNote: false
      }
    }
    setStatus("#bridge-status", "正在保存设置…")
    const res = (await chrome.runtime.sendMessage({
      type: "BRIDGE_SET_CONFIG",
      patch
    })) as BridgeResponse<BridgeConfig>
    if (!res?.ok) {
      setStatus("#bridge-status", res?.error || "保存失败", "err")
      return
    }
    await refreshBridge()
    setStatus("#bridge-status", "设置与保存目录已更新", "ok")
  })

  document.querySelectorAll<HTMLButtonElement>(".tab-btn:not(.agent-tab-btn)").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.ftab
      document.querySelectorAll<HTMLButtonElement>(".tab-btn:not(.agent-tab-btn)").forEach((b) => {
        b.classList.toggle("active", b === btn)
      })
      el("#note-fields-grid").hidden = target !== "note"
      el("#blogger-fields-grid").hidden = target !== "blogger"
    })
  })

  el("#reset-fields").addEventListener("click", () => {
    currentPrefs = {
      ...currentPrefs,
      copy: {
        ...DEFAULT_COPY_PREFS,
        noteFields: [...DEFAULT_COPY_PREFS.noteFields],
        bloggerFields: [...DEFAULT_COPY_PREFS.bloggerFields]
      }
    }
    applyCopyPrefsToForm(currentPrefs)
    setStatus("#copy-status", "已恢复默认字段（记得点下方保存）")
  })

  el("#save-copy-prefs").addEventListener("click", async () => {
    const noteFields = readCheckedKeys("#note-fields-grid")
    const bloggerFields = readCheckedKeys("#blogger-fields-grid")
    if (!noteFields.length || !bloggerFields.length) {
      setStatus("#copy-status", "笔记与博主均需至少勾选 1 个字段", "err")
      return
    }
    currentPrefs = await savePreferences({
      ...currentPrefs,
      copy: {
        format: el<HTMLSelectElement>("#copy-format").value as CopyFormat,
        contentTopicMode: el<HTMLSelectElement>("#topic-mode").value as ContentTopicMode,
        tagListMode: currentPrefs.copy.tagListMode,
        numberMode: el<HTMLSelectElement>("#number-mode").value as NumberFormatMode,
        durationMode: el<HTMLSelectElement>("#duration-mode").value as DurationFormatMode,
        skipHeader: el<HTMLInputElement>("#skip-header").checked,
        jsonUseRawValue: el<HTMLInputElement>("#json-raw").checked,
        noteFields,
        bloggerFields
      }
    })
    if (bridgeConnected) {
      await chrome.runtime.sendMessage({
        type: "BRIDGE_SET_CONFIG",
        patch: {
          preferences: {
            autoFetchBloggerForNote: currentPrefs.autoFetchBloggerForNote,
            copy: currentPrefs.copy
          }
        }
      })
    }
    setStatus("#copy-status", "复制设置已保存", "ok")
  })

  const checkBtn = el<HTMLButtonElement>("#check-update")
  const applyBtn = el<HTMLButtonElement>("#apply-update")
  const reloadBtn = el<HTMLButtonElement>("#reload-extension")
  const dlLink = el<HTMLAnchorElement>("#download-update")

  reloadBtn.addEventListener("click", async () => {
    reloadBtn.disabled = true
    setStatus("#update-status", "正在重载扩展…")
    await chrome.runtime.sendMessage({ type: "RELOAD_EXTENSION" })
  })

  checkBtn.addEventListener("click", async () => {
    setStatus("#update-status", "正在检查新版本…")
    applyBtn.hidden = true
    dlLink.hidden = true
    const res = (await chrome.runtime.sendMessage({
      type: "CHECK_UPDATE",
      currentVersion: version
    })) as BridgeResponse<UpdateInfo | null>
    if (!res?.ok) {
      setStatus("#update-status", res?.error || "检查更新失败", "err")
      return
    }
    if (!res.data) {
      pendingUpdate = null
      setStatus("#update-status", "当前已是最新版本", "ok")
      return
    }
    pendingUpdate = res.data
    dlLink.href = res.data.downloadUrl
    dlLink.textContent = `手动下载 v${res.data.version}`
    dlLink.hidden = false
    if (bridgeConnected) {
      applyBtn.textContent = `一键升级到 v${res.data.version}`
      applyBtn.hidden = false
    }
    setStatus("#update-status", `发现新版本 v${res.data.version}`, "ok")
  })

  applyBtn.addEventListener("click", async () => {
    if (!pendingUpdate) return
    applyBtn.disabled = true
    checkBtn.disabled = true
    setStatus("#update-status", `正在准备 v${pendingUpdate.version}…`)
    const res = (await chrome.runtime.sendMessage({
      type: "APPLY_UPDATE",
      update: pendingUpdate
    })) as BridgeResponse<ApplyUpdateResult>
    if (!res?.ok) {
      applyBtn.disabled = false
      checkBtn.disabled = false
      setStatus("#update-status", res?.error || "升级未成功，可点旁边的手动下载安装包", "err")
      return
    }
    setStatus("#update-status", `已升级到 v${res.data.version}，正在重载扩展…`, "ok")
  })
}

void init()
