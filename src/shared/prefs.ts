import { BLOGGER_COLUMNS, DEFAULT_COPY_PREFS, DEFAULT_PREFS, NOTE_COLUMNS } from "./fields"
import type { CopyPreferences, ExtensionPreferences } from "./types"

const STORAGE_PREFS_KEY = "redclipper_preferences"
const VALID_NOTE_FIELD_KEYS = new Set(NOTE_COLUMNS.map((c) => c.key))
const VALID_BLOGGER_FIELD_KEYS = new Set(BLOGGER_COLUMNS.map((c) => c.key))

function sanitizeFieldKeys(raw: unknown, valid: Set<string>, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback]
  const filtered = raw.map(String).filter((k) => valid.has(k))
  return filtered.length ? filtered : [...fallback]
}

export function mergePreferences(raw: unknown): ExtensionPreferences {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_PREFS,
      copy: {
        ...DEFAULT_COPY_PREFS,
        noteFields: [...DEFAULT_COPY_PREFS.noteFields],
        bloggerFields: [...DEFAULT_COPY_PREFS.bloggerFields]
      }
    }
  }
  const obj = raw as Record<string, unknown>
  const rawCopy = (obj.copy || {}) as Partial<CopyPreferences>
  const rawScope = typeof obj.defaultScope === "string" ? obj.defaultScope.trim() : ""
  const defaultScope = rawScope || "auto"

  return {
    defaultScope,
    autoFetchBloggerForNote: obj.autoFetchBloggerForNote === true,
    copy: {
      format:
        rawCopy.format === "json" || rawCopy.format === "csv" || rawCopy.format === "tsv"
          ? rawCopy.format
          : "default",
      skipHeader: Boolean(rawCopy.skipHeader),
      jsonUseRawValue: Boolean(rawCopy.jsonUseRawValue),
      contentTopicMode:
        rawCopy.contentTopicMode === "normalizeTopics" || rawCopy.contentTopicMode === "removeTopics"
          ? rawCopy.contentTopicMode
          : "keep",
      tagListMode:
        rawCopy.tagListMode === "withHash" || rawCopy.tagListMode === "text" ? rawCopy.tagListMode : "plain",
      numberMode:
        rawCopy.numberMode === "wan" || rawCopy.numberMode === "wanSuffix" ? rawCopy.numberMode : "raw",
      durationMode:
        rawCopy.durationMode === "seconds" || rawCopy.durationMode === "clock"
          ? rawCopy.durationMode
          : "human",
      noteFields: sanitizeFieldKeys(rawCopy.noteFields, VALID_NOTE_FIELD_KEYS, DEFAULT_COPY_PREFS.noteFields),
      bloggerFields: sanitizeFieldKeys(
        rawCopy.bloggerFields,
        VALID_BLOGGER_FIELD_KEYS,
        DEFAULT_COPY_PREFS.bloggerFields
      )
    }
  }
}

export async function loadPreferences(): Promise<ExtensionPreferences> {
  const res = await chrome.storage.local.get(STORAGE_PREFS_KEY)
  return mergePreferences(res[STORAGE_PREFS_KEY])
}

export async function savePreferences(prefs: ExtensionPreferences): Promise<ExtensionPreferences> {
  const merged = mergePreferences(prefs)
  await chrome.storage.local.set({ [STORAGE_PREFS_KEY]: merged })
  return merged
}

export function applyBridgeConfigToPreferences(
  prefs: ExtensionPreferences,
  cfg?: { default_scope?: string; preferences?: { autoFetchBloggerForNote?: boolean; copy?: Partial<CopyPreferences> } }
): ExtensionPreferences {
  if (!cfg) return prefs
  const bridgeCopy = cfg.preferences?.copy
  return mergePreferences({
    ...prefs,
    ...(typeof cfg.default_scope === "string" && cfg.default_scope.trim()
      ? { defaultScope: cfg.default_scope.trim() }
      : {}),
    ...(typeof cfg.preferences?.autoFetchBloggerForNote === "boolean"
      ? { autoFetchBloggerForNote: cfg.preferences.autoFetchBloggerForNote }
      : {}),
    copy: {
      ...prefs.copy,
      ...(bridgeCopy || {}),
      noteFields:
        Array.isArray(bridgeCopy?.noteFields) && bridgeCopy.noteFields.length
          ? bridgeCopy.noteFields
          : prefs.copy.noteFields,
      bloggerFields:
        Array.isArray(bridgeCopy?.bloggerFields) && bridgeCopy.bloggerFields.length
          ? bridgeCopy.bloggerFields
          : prefs.copy.bloggerFields
    }
  })
}
