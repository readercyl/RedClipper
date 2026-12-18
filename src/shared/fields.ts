import type {
  ColumnDef,
  ContentTopicMode,
  CopyFormat,
  CopyPreferences,
  DurationFormatMode,
  ExtensionPreferences,
  NumberFormatMode,
  TagListMode,
  XhsBloggerRecord,
  XhsNoteRecord
} from "./types"

export const NOTE_COLUMNS: ColumnDef<XhsNoteRecord>[] = [
  { key: "note_id", name: "笔记ID", category: "笔记信息", defaultEnabled: true, kind: "text" },
  { key: "url", name: "笔记链接", category: "笔记信息", defaultEnabled: true, kind: "url" },
  { key: "type", name: "笔记类型", category: "笔记信息", defaultEnabled: true, kind: "text" },
  { key: "title", name: "笔记标题", category: "笔记信息", defaultEnabled: true, kind: "text" },
  { key: "content", name: "笔记内容", category: "笔记信息", defaultEnabled: true, kind: "content" },
  { key: "tag_list", name: "笔记话题", category: "笔记信息", defaultEnabled: true, kind: "tags" },
  { key: "liked_count", name: "点赞量", category: "笔记信息", defaultEnabled: true, kind: "number" },
  { key: "collected_count", name: "收藏量", category: "笔记信息", defaultEnabled: true, kind: "number" },
  { key: "comment_count", name: "评论量", category: "笔记信息", defaultEnabled: true, kind: "number" },
  { key: "share_count", name: "分享量", category: "笔记信息", defaultEnabled: true, kind: "number" },
  { key: "create_date", name: "发布日期", category: "笔记信息", defaultEnabled: false, kind: "text" },
  { key: "create_time", name: "发布时间", category: "笔记信息", defaultEnabled: true, kind: "date" },
  { key: "update_time", name: "更新时间", category: "笔记信息", defaultEnabled: true, kind: "date" },
  { key: "ip_location", name: "IP地址", category: "笔记信息", defaultEnabled: true, kind: "text" },
  { key: "user.user_id", name: "博主ID", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "user.url", name: "博主链接", category: "博主信息", defaultEnabled: true, kind: "url" },
  { key: "user.nickname", name: "博主昵称", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "user.red_id", name: "小红书号", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "user.fans_count", name: "粉丝数", category: "博主信息", defaultEnabled: true, kind: "number" },
  { key: "user.interaction_count", name: "获赞与收藏", category: "博主信息", defaultEnabled: true, kind: "number" },
  { key: "user.desc", name: "博主简介", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "image_count", name: "图片数量", category: "媒体与采集", defaultEnabled: true, kind: "number" },
  { key: "note_cover", name: "笔记封面链接", category: "媒体与采集", defaultEnabled: true, kind: "url" },
  { key: "image_urls", name: "笔记图片链接", category: "媒体与采集", defaultEnabled: true, kind: "multiline_url" },
  { key: "duration", name: "笔记视频时长", category: "媒体与采集", defaultEnabled: true, kind: "duration" },
  { key: "video_play_url", name: "笔记视频链接", category: "媒体与采集", defaultEnabled: true, kind: "url" },
  { key: "search_keywords", name: "来源关键词", category: "媒体与采集", defaultEnabled: false, kind: "tags" },
  { key: "collected_at", name: "采集时间", category: "媒体与采集", defaultEnabled: true, kind: "date" },
  { key: "video_transcript", name: "视频文稿", category: "媒体与采集", defaultEnabled: false, kind: "text" }
]

export const BLOGGER_COLUMNS: ColumnDef<XhsBloggerRecord>[] = [
  { key: "user_id", name: "博主ID", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "url", name: "博主链接", category: "博主信息", defaultEnabled: true, kind: "url" },
  { key: "pgy_url", name: "博主蒲公英链接", category: "博主信息", defaultEnabled: true, kind: "url" },
  { key: "nickname", name: "博主昵称", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "avatar", name: "博主头像链接", category: "博主信息", defaultEnabled: true, kind: "url" },
  { key: "red_id", name: "小红书号", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "fans_count", name: "粉丝数", category: "博主信息", defaultEnabled: true, kind: "number" },
  { key: "gender", name: "博主性别", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "desc", name: "博主简介", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "interaction_count", name: "获赞与收藏", category: "博主信息", defaultEnabled: true, kind: "number" },
  { key: "follows_count", name: "关注", category: "博主信息", defaultEnabled: true, kind: "number" },
  { key: "ip_location", name: "IP地址", category: "博主信息", defaultEnabled: true, kind: "text" },
  { key: "profession_tag", name: "职业标签", category: "标签与统计", defaultEnabled: true, kind: "text" },
  { key: "location_tag", name: "地区标签", category: "标签与统计", defaultEnabled: true, kind: "text" },
  { key: "birthday_tag", name: "生日标签", category: "标签与统计", defaultEnabled: true, kind: "text" },
  { key: "college_tag", name: "学校标签", category: "标签与统计", defaultEnabled: true, kind: "text" },
  { key: "note_count", name: "笔记数", category: "标签与统计", defaultEnabled: true, kind: "number" },
  { key: "search_keywords", name: "来源关键词", category: "标签与统计", defaultEnabled: false, kind: "tags" },
  { key: "collected_at", name: "采集时间", category: "标签与统计", defaultEnabled: true, kind: "date" }
]

export const DEFAULT_COPY_PREFS: CopyPreferences = {
  format: "default",
  skipHeader: false,
  jsonUseRawValue: false,
  contentTopicMode: "keep",
  tagListMode: "plain",
  numberMode: "raw",
  durationMode: "human",
  noteFields: NOTE_COLUMNS.filter((c) => c.defaultEnabled).map((c) => c.key),
  bloggerFields: BLOGGER_COLUMNS.filter((c) => c.defaultEnabled).map((c) => c.key)
}

export const DEFAULT_PREFS: ExtensionPreferences = {
  defaultScope: "auto",
  autoFetchBloggerForNote: false,
  copy: DEFAULT_COPY_PREFS
}

export function formatTimestamp(ts: number | null | undefined): string {
  if (ts === null || ts === undefined || !Number.isFinite(ts) || ts <= 0) return ""
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatContentTopics(content: string, mode: ContentTopicMode): string {
  if (!content) return ""
  if (mode === "normalizeTopics") {
    return content.replace(/#([^#\[\]\n]+?)\[话题\]#/g, "#$1").trim()
  }
  if (mode === "removeTopics") {
    return content.replace(/(\s*#[^#\[\]\n]+?\[话题\]#\s*)+$/g, "").trim()
  }
  return content
}

export function formatTagList(tags: string[], mode: TagListMode): string {
  if (!Array.isArray(tags) || !tags.length) return ""
  const clean = Array.from(new Set(tags.map((t) => t.replace(/^#+/, "").trim()).filter(Boolean)))
  if (mode === "withHash") return clean.map((t) => `#${t}`).join(",")
  if (mode === "text") return clean.map((t) => `#${t}`).join(" ")
  return clean.join(",")
}

export function formatNumberValue(val: number | null | undefined, mode: NumberFormatMode): string | number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null
  if (mode === "wan") {
    return Number((val / 10000).toFixed(4))
  }
  if (mode === "wanSuffix") {
    const num = Number((val / 10000).toFixed(2))
    return `${num}w`
  }
  return val
}

export function formatDurationValue(sec: number | null | undefined, mode: DurationFormatMode): string | number | null {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return null
  if (mode === "seconds") return sec
  const total = Math.ceil(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (mode === "clock") {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
  }
  return h > 0 ? `${h}小时${m}分${s}秒` : m > 0 ? `${m}分${s}秒` : `${s}秒`
}

function resolveCellValue<T extends object>(
  col: ColumnDef<T>,
  record: T,
  prefs: CopyPreferences,
  rawJson: boolean
): string | number | null {
  const val = (record as Record<string, unknown>)[col.key]
  if (val === null || val === undefined || val === "") return null
  switch (col.kind) {
    case "number": {
      const n = typeof val === "number" ? val : Number(val)
      if (!Number.isFinite(n)) return null
      return rawJson ? n : formatNumberValue(n, prefs.numberMode)
    }
    case "date": {
      const n = typeof val === "number" ? val : Number(val)
      return formatTimestamp(n) || null
    }
    case "duration": {
      const n = typeof val === "number" ? val : Number(val)
      if (!Number.isFinite(n)) return null
      return rawJson ? n : formatDurationValue(n, prefs.durationMode)
    }
    case "content":
      return formatContentTopics(String(val), prefs.contentTopicMode)
    case "tags": {
      const arr = Array.isArray(val) ? (val as string[]) : []
      if (!arr.length) return null
      return col.key === "tag_list" ? formatTagList(arr, prefs.tagListMode) : arr.join(",")
    }
    default:
      return String(val)
  }
}

function escapeCsvCell(val: string | number | null): string {
  if (val === null || val === undefined) return ""
  const s = String(val)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function escapeTsvCell(val: string | number | null): string {
  if (val === null || val === undefined) return ""
  return String(val).replace(/[\t\r\n]+/g, " ")
}

export function formatRecordForCopy<T extends object>(params: {
  record: T
  columns: ColumnDef<T>[]
  selectedKeys?: string[]
  prefs?: CopyPreferences
  formatOverride?: CopyFormat
}): string {
  const prefs = params.prefs || DEFAULT_COPY_PREFS
  const format = params.formatOverride || prefs.format
  const keySet = new Set(
    params.selectedKeys && params.selectedKeys.length
      ? params.selectedKeys
      : params.columns.filter((c) => c.defaultEnabled).map((c) => c.key)
  )
  const activeCols = params.columns.filter((c) => keySet.has(c.key))
  const useRaw = format === "json" && prefs.jsonUseRawValue

  if (format === "json") {
    const obj: Record<string, string | number | null> = {}
    for (const col of activeCols) {
      obj[col.name] = resolveCellValue(col, params.record, prefs, useRaw)
    }
    return JSON.stringify(obj, null, 2)
  }

  if (format === "csv") {
    const headers = activeCols.map((c) => escapeCsvCell(c.name)).join(",")
    const row = activeCols.map((c) => escapeCsvCell(resolveCellValue(c, params.record, prefs, false))).join(",")
    return prefs.skipHeader ? row : `${headers}\n${row}`
  }

  if (format === "tsv") {
    const headers = activeCols.map((c) => escapeTsvCell(c.name)).join("\t")
    const row = activeCols.map((c) => escapeTsvCell(resolveCellValue(c, params.record, prefs, false))).join("\t")
    return prefs.skipHeader ? row : `${headers}\n${row}`
  }

  // Default key-value text (aligned with 社媒助手 `字段名：值` format and compatible with 自媒体工作台)
  return activeCols
    .map((col) => {
      const v = resolveCellValue(col, params.record, prefs, false)
      return `${col.name}：${v === null || v === undefined ? "" : v}`
    })
    .join("\n")
}
