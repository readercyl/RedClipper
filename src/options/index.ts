import {
  AGENT_SKILL_MARKDOWN,
  type AgentPromptScenario,
  buildAgentPrompt,
  buildInstallCommand
} from "../shared/agent-prompts"
import { BLOGGER_COLUMNS, DEFAULT_COPY_PREFS, NOTE_COLUMNS } from "../shared/fields"
import type { ApplyUpdateResult, BridgeResponse } from "../shared/messages"
import { loadPreferences, resolveEffectiveUsageMode, savePreferences } from "../shared/prefs"
import { compareVersions } from "../shared/semver"
import type {
  AccountScopeChoice,
  BridgeConfig,
  ColumnDef,
  ContentTopicMode,
  CopyFormat,
  DurationFormatMode,
  EffectiveUsageMode,
  ExtensionPreferences,
  NativeBridgeStatus,
  NumberFormatMode,
  UpdateInfo,
  UsageModePreference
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
let standaloneTotal = 0
let detectedBrowserDir = ""
let currentDataMode: "workbench" | "folder" = "folder"
let currentDbPath = ""
let currentScopes: string[] = ["默认分组"]
let activeAgentScenario: AgentPromptScenario = "library"
let agentTabManuallySelected = false
let sectionAutoApplied = false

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

function setActiveAgentTab(scenario: AgentPromptScenario): void {
  activeAgentScenario = scenario
  document.querySelectorAll<HTMLButtonElement>(".agent-tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.atab === scenario)
  })
  updateAgentPromptPreview()
}

function updateUsageModeUI(forceFoldSync = false): void {
  const pref: UsageModePreference = currentPrefs.usageMode || "auto"
  const effective: EffectiveUsageMode = resolveEffectiveUsageMode(pref, {
    connected: bridgeConnected,
    standaloneTotal
  })
  document.querySelectorAll<HTMLButtonElement>("[data-usage-mode]").forEach((btn) => {
    const active = btn.dataset.usageMode === pref
    btn.classList.toggle("active", active)
    btn.setAttribute("aria-checked", String(active))
  })
  const pill = el("#mode-active-pill")
  const hint = el("#usage-mode-hint")
  if (effective === "copy") {
    pill.textContent = "仅复制生效"
    pill.className = "tag-pill"
    hint.textContent =
      pref === "copy"
        ? "已设为仅复制：小红书页面只保留一键复制按钮，不会新增记录（已有记录不会被删除）。"
        : "当前未装本机助手且无本地记录，已自动使用最轻量的「仅复制」模式；需要存库或接 AI 时，切换上方选项或展开下方可选卡片。"
  } else {
    const srcLabel = bridgeConnected
      ? currentDataMode === "workbench"
        ? "已连接工作台"
        : "已连接本地库"
      : standaloneTotal > 0
        ? `浏览器内已存 ${standaloneTotal} 条`
        : "浏览器暂存模式"
    pill.textContent = "完整入库生效"
    pill.className = "tag-pill ok"
    hint.textContent = `当前生效：完整入库（${srcLabel}）。如只需要复制字段，可随时切到「仅复制」。`
  }

  if (forceFoldSync || !sectionAutoApplied) {
    sectionAutoApplied = true
    const shouldOpen = effective === "library"
    ;(el("#library-section") as HTMLDetailsElement).open = shouldOpen
    ;(el("#agent-section") as HTMLDetailsElement).open = shouldOpen
  }
  if (!agentTabManuallySelected) {
    setActiveAgentTab(effective === "copy" ? "clipboard" : "library")
  }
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
    dbPath: currentDbPath || undefined,
    installDir: installDirVal || undefined,
    scopes: previewScopes,
    githubRepo: githubRepoVal || undefined
  })
}

function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function updateStandaloneBox(params: {
  connected: boolean
  notesCount: number
  creatorsCount: number
}): void {
  const box = el("#standalone-box")
  const total = params.notesCount + params.creatorsCount
  const showBox = total > 0 || !params.connected
  box.hidden = !showBox
  if (!showBox) return

  const summary = el("#standalone-summary")
  const syncBtn = el<HTMLButtonElement>("#sync-standalone-btn")
  const jsonBtn = el<HTMLButtonElement>("#export-standalone-json")
  const nCsvBtn = el<HTMLButtonElement>("#export-standalone-notes-csv")
  const cCsvBtn = el<HTMLButtonElement>("#export-standalone-creators-csv")
  const clearBtn = el<HTMLButtonElement>("#clear-standalone-btn")

  if (params.connected) {
    summary.textContent = `检测到此前浏览器独立模式暂存了 ${params.notesCount} 条笔记 / ${params.creatorsCount} 位博主，可一键同步到本地数据库：`
    syncBtn.hidden = total === 0
  } else {
    summary.textContent = `浏览器内已保存：笔记 ${params.notesCount} 条 / 博主 ${params.creatorsCount} 位（无需安装即可直接导出或清空）`
    syncBtn.hidden = true
  }
  jsonBtn.disabled = total === 0
  nCsvBtn.disabled = params.notesCount === 0
  cCsvBtn.disabled = params.creatorsCount === 0
  clearBtn.disabled = total === 0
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
    standaloneTotal = (res.data.standaloneNotesCount ?? 0) + (res.data.standaloneCreatorsCount ?? 0)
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
    const dbHint = el("#db-path-hint")
    currentDbPath = res.data.dbPath || ""
    if (res.data.dbPath) {
      dbHint.textContent = `本地 SQLite 数据库：${res.data.dbPath}（随写入自动同步，支持 redclipper sql 只读查询）`
      dbHint.hidden = false
    } else {
      dbHint.hidden = true
    }
    const modeName = currentDataMode === "workbench" ? "已连接工作台" : "已连本地对标库"
    badge.textContent = `${modeName} · 笔记 ${res.data.notesCount ?? 0} / 博主 ${res.data.creatorsCount ?? 0}`
    updateStandaloneBox({
      connected: true,
      notesCount: res.data.standaloneNotesCount ?? 0,
      creatorsCount: res.data.standaloneCreatorsCount ?? 0
    })
    updateUsageModeUI(false)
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
    currentDbPath = ""
    const availScopes = res?.ok && res.data.availableScopes?.length ? res.data.availableScopes : ["默认分组"]
    currentScopes = availScopes
    renderScopeOptions(availScopes, currentPrefs.defaultScope)
    el<HTMLInputElement>("#custom-scopes").value =
      availScopes.length === 1 && availScopes[0] === "默认分组" ? "" : availScopes.join(", ")
    el("#scope-mode-hint").hidden = true
    el("#db-path-hint").hidden = true
    alignBtn.hidden = true
    reloadBtn.hidden = true
    const sNotes = res?.ok ? res.data.standaloneNotesCount ?? res.data.notesCount ?? 0 : 0
    const sCreators = res?.ok ? res.data.standaloneCreatorsCount ?? res.data.creatorsCount ?? 0 : 0
    standaloneTotal = sNotes + sCreators
    badge.textContent =
      standaloneTotal > 0 ? `浏览器独立模式 · 笔记 ${sNotes} / 博主 ${sCreators}` : "未连接本机助手"
    guide.hidden = false
    updateStandaloneBox({ connected: false, notesCount: sNotes, creatorsCount: sCreators })
    updateUsageModeUI(false)
    updateAgentPromptPreview()
    setStatus("#bridge-status", "未装本机助手不影响复制或浏览器内暂存；需要直写本地库时再运行上方命令", "")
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

  document.querySelectorAll<HTMLButtonElement>("[data-usage-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = (btn.dataset.usageMode || "auto") as UsageModePreference
      agentTabManuallySelected = false
      currentPrefs = await savePreferences({ ...currentPrefs, usageMode: mode })
      updateUsageModeUI(true)
    })
  })

  document.querySelectorAll<HTMLButtonElement>(".agent-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      agentTabManuallySelected = true
      setActiveAgentTab((btn.dataset.atab || "library") as AgentPromptScenario)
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

  el("#sync-standalone-btn").addEventListener("click", async () => {
    setStatus("#bridge-status", "正在将浏览器暂存记录同步到本地数据库…")
    const res = (await chrome.runtime.sendMessage({
      type: "SYNC_STANDALONE_TO_BRIDGE"
    })) as BridgeResponse<{ synced_notes: number; synced_creators: number }>
    if (!res?.ok) {
      setStatus("#bridge-status", res?.error || "同步失败", "err")
      return
    }
    await refreshBridge()
    setStatus(
      "#bridge-status",
      `已同步 ${res.data.synced_notes} 条笔记与 ${res.data.synced_creators} 位博主到本地数据库`,
      "ok"
    )
  })

  el("#export-standalone-json").addEventListener("click", async () => {
    const res = (await chrome.runtime.sendMessage({ type: "EXPORT_STANDALONE" })) as BridgeResponse<{
      notes: unknown[]
      creators: unknown[]
    }>
    if (!res?.ok) return
    const payload = JSON.stringify({ notes: res.data.notes, creators: res.data.creators }, null, 2)
    triggerDownload(`redclipper-browser-export-${Date.now()}.json`, payload, "application/json;charset=utf-8")
    setStatus("#bridge-status", "已导出浏览器存储 JSON", "ok")
  })

  el("#export-standalone-notes-csv").addEventListener("click", async () => {
    const res = (await chrome.runtime.sendMessage({ type: "EXPORT_STANDALONE" })) as BridgeResponse<{
      notesCsv: string
    }>
    if (!res?.ok) return
    triggerDownload(`redclipper-notes-${Date.now()}.csv`, res.data.notesCsv, "text/csv;charset=utf-8")
    setStatus("#bridge-status", "已导出笔记 CSV", "ok")
  })

  el("#export-standalone-creators-csv").addEventListener("click", async () => {
    const res = (await chrome.runtime.sendMessage({ type: "EXPORT_STANDALONE" })) as BridgeResponse<{
      creatorsCsv: string
    }>
    if (!res?.ok) return
    triggerDownload(`redclipper-creators-${Date.now()}.csv`, res.data.creatorsCsv, "text/csv;charset=utf-8")
    setStatus("#bridge-status", "已导出博主 CSV", "ok")
  })

  el("#clear-standalone-btn").addEventListener("click", async () => {
    if (!window.confirm("确定清空浏览器内暂存的采集记录吗？该操作不可恢复。")) return
    await chrome.runtime.sendMessage({ type: "CLEAR_STANDALONE" })
    await refreshBridge()
    setStatus("#bridge-status", "已清空浏览器暂存记录", "ok")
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
    const customScopes = parseCustomScopesInput(el<HTMLInputElement>("#custom-scopes").value)
    currentPrefs = await savePreferences({
      ...currentPrefs,
      defaultScope,
      autoFetchBloggerForNote: false
    })

    if (!bridgeConnected) {
      await chrome.runtime.sendMessage({ type: "SET_STANDALONE_SCOPES", scopes: customScopes })
      await refreshBridge()
      setStatus("#bridge-status", "已保存独立模式分组与扩展设置", "ok")
      return
    }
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
