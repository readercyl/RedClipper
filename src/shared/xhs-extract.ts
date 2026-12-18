import type { XhsBloggerRecord, XhsNoteRecord } from "./types"

const VIDEO_HOSTS = ["https://sns-video-bd.xhscdn.com", "https://sns-video-hw.xhscdn.com"]
const IMG_HOST = "https://sns-img-bd.xhscdn.com"

/** Unwrap Vue 3 reactive/ref wrappers produced in window.__INITIAL_STATE__. */
export function unwrapVueState<T = unknown>(input: T, seen = new WeakMap<object, unknown>()): T {
  if (input === null || typeof input !== "object") return input
  const obj = input as Record<string, unknown>
  if (seen.has(obj)) return seen.get(obj) as T
  if (Array.isArray(obj)) {
    const arr: unknown[] = []
    seen.set(obj, arr)
    for (const item of obj) arr.push(unwrapVueState(item, seen))
    return arr as unknown as T
  }
  if ("_rawValue" in obj && Object.keys(obj).some((k) => k === "__v_isRef" || k === "_value" || k === "dep")) {
    return unwrapVueState(obj._rawValue as T, seen)
  }
  if ("value" in obj && obj.__v_isRef === true) {
    return unwrapVueState(obj.value as T, seen)
  }
  const out: Record<string, unknown> = {}
  seen.set(obj, out)
  for (const [k, v] of Object.entries(obj)) {
    if (k === "__v_raw" || k === "__v_skip" || k === "dep") continue
    out[k] = unwrapVueState(v, seen)
  }
  return out as T
}

function toSnakeKey(key: string): string {
  if (!/^[A-Za-z0-9_]+$/.test(key)) return key
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
}

/** Recursively normalize camelCase keys (like XHS __INITIAL_STATE__) to snake_case. */
export function normalizeKeysToSnakeCase<T = unknown>(
  input: T,
  seen = new WeakMap<object, unknown>()
): T {
  const unwrapped = unwrapVueState(input)
  if (unwrapped === null || typeof unwrapped !== "object") return unwrapped
  const obj = unwrapped as Record<string, unknown>
  if (seen.has(obj)) return seen.get(obj) as T
  if (Array.isArray(obj)) {
    const arr: unknown[] = []
    seen.set(obj, arr)
    for (const item of obj) arr.push(normalizeKeysToSnakeCase(item, seen))
    return arr as unknown as T
  }
  const out: Record<string, unknown> = {}
  seen.set(obj, out)
  for (const [rawKey, val] of Object.entries(obj)) {
    const normalizedVal = normalizeKeysToSnakeCase(val, seen)
    const snake = toSnakeKey(rawKey)
    if (
      !(snake in out) ||
      out[snake] === undefined ||
      out[snake] === null ||
      out[snake] === ""
    ) {
      out[snake] = normalizedVal
    }
  }
  return out as T
}

export function parseCountValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : null
  const text = String(raw).trim().replace(/[￥¥,+\s]/g, "")
  if (!text || text === "-" || text === "—" || text === "无" || text === "未知") return null
  const m = /^([+-]?[\d.]+)([a-zA-Z\u4e00-\u9fa5]*)$/.exec(text)
  if (!m) return null
  let num = Number(m[1])
  if (!Number.isFinite(num)) return null
  const unit = (m[2] || "").toLowerCase()
  const mult: Record<string, number> = {
    w: 10000,
    "万": 10000,
    k: 1000,
    "千": 1000,
    "亿": 100000000
  }
  if (unit && mult[unit]) {
    num *= mult[unit]
  } else if (unit) {
    return null
  }
  return Math.max(0, Math.round(num))
}

export function extractTopicsFromText(desc: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of String(desc || "").matchAll(/#([^#\n\r\[\]]+?)\[话题\]#/g)) {
    const name = m[1].trim()
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase())
      out.push(name)
    }
  }
  if (!out.length) {
    for (const m of String(desc || "").matchAll(/#([^\s#\n\r\[\]【】]+)(?=\s|#|$)/g)) {
      const name = m[1].trim()
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase())
        out.push(name)
      }
    }
  }
  return out
}

export function buildXhsImageUrl(img: Record<string, unknown> | null | undefined, format = "jpg"): string {
  if (!img || typeof img !== "object") return ""
  const norm = normalizeKeysToSnakeCase(img) as Record<string, unknown>
  const infoList = Array.isArray(norm.info_list) ? (norm.info_list as Array<Record<string, unknown>>) : []
  const dftInfo = infoList.find((x) => x && x.image_scene === "WB_DFT" && typeof x.url === "string" && x.url.trim())
  const rawUrl = String(
    norm.url_default ||
      norm.url ||
      norm.url_pre ||
      norm.url_large ||
      norm.url_size_large ||
      (dftInfo && dftInfo.url) ||
      (infoList[0] && infoList[0].url) ||
      ""
  ).trim()
  if (!rawUrl) return ""
  try {
    const parsed = new URL(rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl)
    const parts = parsed.pathname.split("/").filter(Boolean).reverse()
    if (!parts.length) return parsed.toString()
    let objectKey = parts[0].split("!")[0]
    if (parts.length >= 4) {
      for (let i = 1; i < parts.length - 2; i += 1) {
        objectKey = `${parts[i]}/${objectKey}`
      }
    }
    if (!objectKey) return parsed.toString()
    return format ? `${IMG_HOST}/${objectKey}?imageView2/format/${format}` : `${IMG_HOST}/${objectKey}`
  } catch {
    return rawUrl
  }
}

function qualityRank(width: number, height: number): string {
  const shortSide = Math.min(width || 0, height || 0)
  if (shortSide <= 0) return "720P"
  if (shortSide < 720) return "540P"
  if (shortSide <= 900) return "720P"
  if (shortSide < 1440) return "1080P"
  if (shortSide < 2160) return "2K"
  return "4K"
}

export function extractVideoStreams(videoInput: Record<string, unknown> | null | undefined): {
  originUrl: string
  bestUrl: string
  duration: number | null
  subtitleUrl: string
} {
  if (!videoInput || typeof videoInput !== "object") {
    return { originUrl: "", bestUrl: "", duration: null, subtitleUrl: "" }
  }
  const video = normalizeKeysToSnakeCase(videoInput) as Record<string, unknown>
  const consumer = (video.consumer || {}) as Record<string, unknown>
  const originKey = typeof consumer.origin_video_key === "string" ? consumer.origin_video_key.trim() : ""
  const originUrl = originKey ? `${VIDEO_HOSTS[0]}/${originKey}` : ""

  let mediaV2: Record<string, unknown> | undefined
  if (typeof video.media_v2 === "string") {
    try {
      const parsed = JSON.parse(video.media_v2) as unknown
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        mediaV2 = normalizeKeysToSnakeCase(parsed) as Record<string, unknown>
      }
    } catch {
      mediaV2 = undefined
    }
  }
  const media = (video.media || {}) as Record<string, unknown>
  const rawStreams: Array<Record<string, unknown>> = []
  for (const streamObj of [media.stream, mediaV2?.stream]) {
    if (!streamObj || typeof streamObj !== "object") continue
    for (const val of Object.values(streamObj as Record<string, unknown>)) {
      if (Array.isArray(val)) {
        for (const entry of val) {
          if (entry && typeof entry === "object") {
            const rec = entry as Record<string, unknown>
            const backups = Array.isArray(rec.backup_urls) ? (rec.backup_urls as string[]) : []
            if (rec.master_url || backups[0]) rawStreams.push(rec)
          }
        }
      }
    }
  }

  let candidates = rawStreams.filter(
    (s) => Number(s.audio_bitrate || 0) > 0 || Number(s.audio_channels || 0) > 0
  )
  if (!candidates.length) candidates = rawStreams
  const noWatermark = candidates.filter(
    (s) => !String(s.stream_desc || "").startsWith("WM_") && s.stream_type !== 259
  )
  if (noWatermark.length) candidates = noWatermark

  const byQuality: Record<string, { url: string; size: number }> = {}
  for (const c of candidates) {
    const backups = Array.isArray(c.backup_urls) ? (c.backup_urls as string[]) : []
    const url = String(c.master_url || backups[0] || "").trim()
    if (!url) continue
    const q = qualityRank(Number(c.width || 0), Number(c.height || 0))
    const sz = Number(c.size || 0)
    if (!byQuality[q] || byQuality[q].size < sz) {
      byQuality[q] = { url, size: sz }
    }
  }
  const bestStreamUrl =
    byQuality["4K"]?.url ||
    byQuality["2K"]?.url ||
    byQuality["1080P"]?.url ||
    byQuality["720P"]?.url ||
    byQuality["540P"]?.url ||
    ""

  const capa = (video.capa || {}) as Record<string, unknown>
  const rawDur = capa.duration
  const duration =
    typeof rawDur === "number" && Number.isFinite(rawDur) && rawDur >= 0 ? rawDur : null

  const subtitles = (video.subtitles || mediaV2?.subtitles || {}) as Record<string, unknown>
  let subtitleUrl = ""
  for (const bucket of [subtitles.source, subtitles["zh-CN"]]) {
    if (Array.isArray(bucket) && bucket[0] && typeof bucket[0] === "object") {
      const u = (bucket[0] as Record<string, unknown>).url
      if (typeof u === "string" && u.trim()) {
        subtitleUrl = u.trim()
        break
      }
    }
  }

  return {
    originUrl,
    bestUrl: originUrl || bestStreamUrl,
    duration,
    subtitleUrl
  }
}

export function parseWebVtt(vttText: string): string {
  const lines = String(vttText || "").replace(/\r\n/g, "\n").split("\n")
  const out: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line === "WEBVTT" || /^\d+$/.test(line)) continue
    if (/^\d{2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->\s*/.test(line)) continue
    if (/^(NOTE|STYLE|REGION)\b/.test(line)) continue
    const clean = line.replace(/<[^>]+>/g, "").trim()
    if (clean && out[out.length - 1] !== clean) out.push(clean)
  }
  return out.join("\n")
}

export function normalizeXhsIdFromUrl(urlStr: string): { kind: "note" | "creator" | "unknown"; id: string } {
  try {
    const u = new URL(urlStr)
    const parts = u.pathname.split("/").filter(Boolean)
    if (
      (u.pathname.startsWith("/explore/") ||
        u.pathname.startsWith("/discovery/item/") ||
        u.pathname.startsWith("/red_video/")) &&
      parts.length >= 2
    ) {
      const candidate = parts[parts.length - 1]
      if (/^[0-9a-zA-Z]{24}$/.test(candidate)) return { kind: "note", id: candidate }
    }
    if (u.pathname.startsWith("/user/profile/") && parts.length === 3 && /^[0-9a-zA-Z]{24}$/.test(parts[2])) {
      return { kind: "creator", id: parts[2] }
    }
    if (u.pathname.startsWith("/user/profile/") && parts.length >= 4 && /^[0-9a-zA-Z]{24}$/.test(parts[parts.length - 1])) {
      return { kind: "note", id: parts[parts.length - 1] }
    }
  } catch {
    return { kind: "unknown", id: "" }
  }
  return { kind: "unknown", id: "" }
}

function normalizeTs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw)
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim())
    return n < 1e11 ? Math.round(n * 1000) : Math.round(n)
  }
  return null
}

function pickHostname(pageUrl: string): string {
  try {
    return new URL(pageUrl).hostname || "www.xiaohongshu.com"
  } catch {
    return "www.xiaohongshu.com"
  }
}

export function extractBloggerRecord(params: {
  rawBlogger: Record<string, unknown>
  userId?: string
  pageUrl: string
  searchNoteCount?: number | null
  searchKeywords?: string[]
  collectedAt?: number
}): XhsBloggerRecord {
  const data = normalizeKeysToSnakeCase(params.rawBlogger || {}) as Record<string, unknown>
  const basic = (data.basic_info || data.basicInfo || data) as Record<string, unknown>
  const interactions = Array.isArray(data.interactions)
    ? (data.interactions as Array<Record<string, unknown>>)
    : []
  const tags = Array.isArray(data.tags) ? (data.tags as Array<Record<string, unknown>>) : []

  const uid = String(params.userId || data.user_id || data.id || basic.user_id || "").trim()
  const host = pickHostname(params.pageUrl)

  const findInteraction = (type: string): number | null => {
    const hit = interactions.find((x) => x.type === type)
    return parseCountValue(hit?.count)
  }
  const findTag = (...types: string[]): string => {
    const hit = tags.find((t) => types.includes(String(t.tag_type || t.tagType || "")))
    return typeof hit?.name === "string" ? hit.name.trim() : ""
  }

  let gender: "男" | "女" | "" = ""
  if (basic.gender === 0 || basic.gender === "0") gender = "男"
  else if (basic.gender === 1 || basic.gender === "1") gender = "女"

  const fans = findInteraction("fans") ?? parseCountValue(data.fans)
  const interactionCount = findInteraction("interaction")
  const followsCount = findInteraction("follows")
  const noteCount =
    params.searchNoteCount ?? parseCountValue(data.note_count) ?? parseCountValue(basic.note_count)

  const profileUrl =
    params.pageUrl && params.pageUrl.includes("/user/profile/")
      ? params.pageUrl
      : uid
        ? `https://${host}/user/profile/${uid}`
        : params.pageUrl

  return {
    user_id: uid,
    url: profileUrl,
    pgy_url: uid ? `https://pgy.xiaohongshu.com/solar/pre-trade/blogger-detail/${uid}` : "",
    nickname: String(basic.nickname || basic.nick_name || data.name || "").trim(),
    avatar: String(basic.images || basic.imageb || data.image || "").trim(),
    red_id: String(basic.red_id || data.red_id || "").trim(),
    fans_count: fans,
    gender,
    desc: String(basic.desc || "").trim(),
    interaction_count: interactionCount,
    follows_count: followsCount,
    ip_location: String(basic.ip_location || "").trim(),
    profession_tag: findTag("profession"),
    location_tag: findTag("location"),
    birthday_tag: findTag("info"),
    college_tag: findTag("college"),
    note_count: noteCount,
    search_keywords: params.searchKeywords || [],
    collected_at: params.collectedAt ?? Date.now(),
    raw_blogger: data
  }
}

export function extractNoteRecord(params: {
  rawNote: Record<string, unknown>
  rawBlogger?: Record<string, unknown> | null
  noteId?: string
  pageUrl: string
  searchKeywords?: string[]
  videoTranscript?: string
  collectedAt?: number
}): XhsNoteRecord {
  const note = normalizeKeysToSnakeCase(params.rawNote || {}) as Record<string, unknown>
  const user = (note.user || {}) as Record<string, unknown>
  const interact = (note.interact_info || note.interactInfo || {}) as Record<string, unknown>
  const imageList = Array.isArray(note.image_list)
    ? (note.image_list as Array<Record<string, unknown>>)
    : Array.isArray(note.imageList)
      ? (note.imageList as Array<Record<string, unknown>>)
      : []

  const nid = String(params.noteId || note.note_id || note.noteId || note.id || "").trim()
  const host = pickHostname(params.pageUrl)
  const noteUrl =
    params.pageUrl && /\/(explore|discovery\/item|red_video)\//.test(params.pageUrl)
      ? params.pageUrl
      : nid
        ? `https://${host}/explore/${nid}`
        : params.pageUrl

  const rawType = String(note.type || "").toLowerCase()
  const isVideo = rawType === "video" || Boolean(note.video)
  const noteType: "视频" | "图文" = isVideo ? "视频" : "图文"
  const desc = String(note.desc || "").trim()

  const rawTags = Array.isArray(note.tag_list) ? (note.tag_list as Array<Record<string, unknown>>) : []
  const topicTags = rawTags
    .filter((t) => t && t.type === "topic" && typeof t.name === "string" && t.name.trim())
    .map((t) => String(t.name).trim())
  const tagList = topicTags.length ? topicTags : extractTopicsFromText(desc)

  const coverUrl = imageList[0]
    ? buildXhsImageUrl(imageList[0], "jpg")
    : buildXhsImageUrl((note.cover || {}) as Record<string, unknown>, "jpg")

  const imageUrlsList =
    imageList.length && !(isVideo && imageList.length <= 1)
      ? imageList.map((img) => buildXhsImageUrl(img, "jpg")).filter(Boolean)
      : []
  const imageCount = isVideo ? null : imageList.length || null

  const videoInfo = isVideo ? extractVideoStreams((note.video || {}) as Record<string, unknown>) : null

  const authorId = String(user.user_id || user.userId || user.userid || "").trim()
  const authorToken = String(user.xsec_token || "").trim()
  const authorUrl = authorId
    ? authorToken
      ? `https://${host}/user/profile/${authorId}?xsec_token=${encodeURIComponent(authorToken)}&xsec_source=pc_note`
      : `https://${host}/user/profile/${authorId}`
    : ""

  let bloggerProfile: XhsBloggerRecord | null = null
  if (params.rawBlogger) {
    bloggerProfile = extractBloggerRecord({
      rawBlogger: params.rawBlogger,
      userId: authorId,
      pageUrl: authorUrl || `https://${host}/user/profile/${authorId}`,
      collectedAt: params.collectedAt
    })
  }

  return {
    note_id: nid,
    url: noteUrl,
    type: noteType,
    title: String(note.title || note.display_title || "").trim(),
    content: desc,
    tag_list: tagList,
    liked_count: parseCountValue(interact.liked_count ?? interact.likedCount ?? note.liked_count),
    collected_count: parseCountValue(interact.collected_count ?? interact.collectedCount),
    comment_count: parseCountValue(interact.comment_count ?? interact.commentCount),
    share_count: parseCountValue(interact.share_count ?? interact.shared_count ?? interact.shareCount),
    create_date: String(note.create_date || "").trim(),
    create_time: normalizeTs(note.time),
    update_time: normalizeTs(note.last_update_time),
    ip_location: String(note.ip_location || "").trim(),
    "user.user_id": authorId,
    "user.url": authorUrl,
    "user.nickname": String(user.nickname || user.nick_name || bloggerProfile?.nickname || "").trim(),
    "user.red_id": bloggerProfile?.red_id || "",
    "user.fans_count": bloggerProfile?.fans_count ?? null,
    "user.interaction_count": bloggerProfile?.interaction_count ?? null,
    "user.desc": bloggerProfile?.desc || "",
    image_count: imageCount,
    note_cover: coverUrl,
    image_urls: imageUrlsList.join("\n"),
    duration: videoInfo?.duration ?? null,
    video_play_url: videoInfo?.bestUrl || "",
    search_keywords: params.searchKeywords || [],
    collected_at: params.collectedAt ?? Date.now(),
    video_transcript: params.videoTranscript || "",
    video_subtitle_url: videoInfo?.subtitleUrl || "",
    raw_note: note,
    ...(params.rawBlogger ? { raw_blogger: unwrapVueState(params.rawBlogger) } : {})
  }
}
