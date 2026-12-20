import { BLOGGER_COLUMNS, DEFAULT_COPY_PREFS, NOTE_COLUMNS, formatRecordForCopy } from "./fields"
import type { SaveClipResult } from "./messages"
import type { LookupItemResult, RecentClipItem, XhsBloggerRecord, XhsNoteRecord } from "./types"

const STORAGE_NOTES_KEY = "redclipper_standalone_notes"
const STORAGE_CREATORS_KEY = "redclipper_standalone_creators"
const STORAGE_SCOPES_KEY = "redclipper_standalone_scopes"

export interface StandaloneNoteEntry {
  id: string
  platform: "xiaohongshu"
  note_id: string
  url: string
  type: "视频" | "图文"
  title: string
  content: string
  hashtags: string[]
  liked_count: number | null
  collected_count: number | null
  comment_count: number | null
  share_count: number | null
  published_at: string
  collected_at: string
  author: string
  author_uid: string
  author_url: string
  image_count: number | null
  cover_url: string
  image_urls: string[]
  duration_sec: number | null
  video_url: string
  account_scope: string
  is_ad_sample?: boolean
  brand_name?: string
  updated_at: string
}

export interface StandaloneCreatorEntry {
  id: string
  platform: "xiaohongshu"
  platform_uid: string
  profile_url: string
  pgy_url: string
  name: string
  cover_url: string
  xhs_id: string
  gender: string
  ip_location: string
  bio: string
  fans_count: number | null
  likes_saves_count: number | null
  following_count: number | null
  account_scope: string
  captured_at: string
  updated_at: string
}

function isoFromMs(rawMs: unknown): string {
  const num = typeof rawMs === "number" ? rawMs : Number(rawMs)
  if (Number.isFinite(num) && num > 0) {
    return new Date(num).toISOString()
  }
  return new Date().toISOString()
}

function extractNoteIdFromAny(noteId?: string, url?: string): string {
  const idClean = String(noteId || "").trim()
  const hex24 = /^(?:xhs:)?([0-9a-f]{24})$/i.exec(idClean)
  if (hex24) return hex24[1].toLowerCase()
  const urlStr = String(url || "").trim()
  const urlMatch = /\/(?:explore|discovery\/item)\/([0-9a-f]{24})/i.exec(urlStr)
  if (urlMatch) return urlMatch[1].toLowerCase()
  return idClean.replace(/^xhs:/i, "").trim()
}

function extractCreatorIdFromAny(userId?: string, url?: string): string {
  const idClean = String(userId || "").trim()
  const uidDirect = /^(?:creator:)?([0-9a-zA-Z]{16,32})$/.exec(idClean)
  if (uidDirect) return uidDirect[1]
  const urlStr = String(url || "").trim()
  const urlMatch = /\/user\/profile\/([0-9a-zA-Z]{16,32})/.exec(urlStr)
  if (urlMatch) return urlMatch[1]
  return idClean.replace(/^creator:/i, "").trim()
}

export async function getStandaloneScopes(): Promise<string[]> {
  const res = await chrome.storage.local.get(STORAGE_SCOPES_KEY)
  const raw = res[STORAGE_SCOPES_KEY]
  if (Array.isArray(raw)) {
    const cleaned = raw.map((x) => String(x || "").trim()).filter(Boolean)
    if (cleaned.length) return cleaned.slice(0, 12)
  }
  return ["默认分组"]
}

export async function setStandaloneScopes(scopes: string[]): Promise<string[]> {
  const cleaned = Array.from(
    new Set(
      scopes
        .map((s) => String(s || "").trim().slice(0, 40))
        .filter((s) => s && s !== "auto" && s !== "自动")
    )
  ).slice(0, 12)
  if (cleaned.length) {
    await chrome.storage.local.set({ [STORAGE_SCOPES_KEY]: cleaned })
    return cleaned
  }
  await chrome.storage.local.remove(STORAGE_SCOPES_KEY)
  return ["默认分组"]
}

async function readNotes(): Promise<StandaloneNoteEntry[]> {
  const res = await chrome.storage.local.get(STORAGE_NOTES_KEY)
  return Array.isArray(res[STORAGE_NOTES_KEY]) ? (res[STORAGE_NOTES_KEY] as StandaloneNoteEntry[]) : []
}

async function readCreators(): Promise<StandaloneCreatorEntry[]> {
  const res = await chrome.storage.local.get(STORAGE_CREATORS_KEY)
  return Array.isArray(res[STORAGE_CREATORS_KEY]) ? (res[STORAGE_CREATORS_KEY] as StandaloneCreatorEntry[]) : []
}

export function buildStandaloneRecentList(
  notes: StandaloneNoteEntry[],
  creators: StandaloneCreatorEntry[],
  limit = 8
): RecentClipItem[] {
  const items: Array<RecentClipItem & { _ts: number }> = []
  for (const n of notes) {
    items.push({
      kind: "note",
      id: n.id,
      title: n.title || "无标题笔记",
      subtitle: n.author || "小红书笔记",
      url: n.url,
      accountScope: n.account_scope || "默认分组",
      savedAt: n.updated_at || n.collected_at,
      _ts: Date.parse(n.updated_at || n.collected_at || "") || 0
    })
  }
  for (const c of creators) {
    items.push({
      kind: "creator",
      id: c.id,
      title: c.name || c.xhs_id || c.platform_uid,
      subtitle: c.xhs_id || c.ip_location || "小红书博主",
      url: c.profile_url,
      accountScope: c.account_scope || "默认分组",
      savedAt: c.updated_at || c.captured_at,
      _ts: Date.parse(c.updated_at || c.captured_at || "") || 0
    })
  }
  items.sort((a, b) => b._ts - a._ts)
  return items.slice(0, limit).map(({ _ts: _drop, ...rest }) => rest)
}

export async function getStandaloneSummary(): Promise<{
  notesCount: number
  creatorsCount: number
  scopes: string[]
  recent: RecentClipItem[]
}> {
  const [notes, creators, scopes] = await Promise.all([readNotes(), readCreators(), getStandaloneScopes()])
  return {
    notesCount: notes.length,
    creatorsCount: creators.length,
    scopes,
    recent: buildStandaloneRecentList(notes, creators, 8)
  }
}

export async function lookupStandaloneItem(
  kind: "note" | "creator",
  id: string,
  url?: string
): Promise<LookupItemResult> {
  if (kind === "note") {
    const nid = extractNoteIdFromAny(id, url)
    const key = nid ? `xhs:${nid}` : id
    const notes = await readNotes()
    const cleanUrl = String(url || "").split("?")[0]
    const found = notes.find(
      (n) => n.id === key || (nid && n.note_id === nid) || (cleanUrl && n.url.split("?")[0] === cleanUrl)
    )
    if (!found) return { exists: false, id: key }
    return {
      exists: true,
      id: found.id,
      accountScope: found.account_scope,
      isAdSample: Boolean(found.is_ad_sample),
      brandName: found.brand_name || "",
      updatedAt: found.updated_at
    }
  }
  const uid = extractCreatorIdFromAny(id, url)
  const key = uid ? `creator:${uid}` : id
  const creators = await readCreators()
  const cleanUrl = String(url || "").split("?")[0]
  const found = creators.find(
    (c) => c.id === key || (uid && c.platform_uid === uid) || (cleanUrl && c.profile_url.split("?")[0] === cleanUrl)
  )
  if (!found) return { exists: false, id: key }
  return {
    exists: true,
    id: found.id,
    accountScope: found.account_scope,
    updatedAt: found.updated_at
  }
}

export async function saveStandaloneNote(params: {
  record: XhsNoteRecord
  accountScope: string
  isAdSample?: boolean
  brandName?: string
}): Promise<SaveClipResult> {
  const [notes, creators, scopes] = await Promise.all([readNotes(), readCreators(), getStandaloneScopes()])
  const r = params.record
  const nid = extractNoteIdFromAny(r.note_id, r.url)
  const key = nid ? `xhs:${nid}` : `xhs:${Date.now()}`
  const cleanUrl = String(r.url || (nid ? `https://www.xiaohongshu.com/explore/${nid}` : "")).trim()
  const idx = notes.findIndex((n) => n.id === key || (nid && n.note_id === nid))
  const prev = idx >= 0 ? notes[idx] : undefined

  const requestedScope = String(params.accountScope || "").trim()
  const resolvedScope =
    requestedScope && requestedScope !== "auto" && requestedScope !== "自动"
      ? requestedScope
      : prev?.account_scope || scopes[0] || "默认分组"

  const nowIso = new Date().toISOString()
  const entry: StandaloneNoteEntry = {
    id: key,
    platform: "xiaohongshu",
    note_id: nid || key.replace(/^xhs:/, ""),
    url: cleanUrl,
    type: r.type === "视频" ? "视频" : "图文",
    title: String(r.title || prev?.title || "无标题笔记"),
    content: String(r.content || prev?.content || ""),
    hashtags: Array.isArray(r.tag_list) ? r.tag_list.map(String) : prev?.hashtags || [],
    liked_count: r.liked_count ?? prev?.liked_count ?? null,
    collected_count: r.collected_count ?? prev?.collected_count ?? null,
    comment_count: r.comment_count ?? prev?.comment_count ?? null,
    share_count: r.share_count ?? prev?.share_count ?? null,
    published_at: r.create_time ? isoFromMs(r.create_time) : prev?.published_at || "",
    collected_at: r.collected_at ? isoFromMs(r.collected_at) : nowIso,
    author: String(r["user.nickname"] || prev?.author || ""),
    author_uid: String(r["user.user_id"] || prev?.author_uid || ""),
    author_url: String(r["user.url"] || prev?.author_url || ""),
    image_count: r.image_count ?? prev?.image_count ?? null,
    cover_url: String(r.note_cover || prev?.cover_url || ""),
    image_urls: r.image_urls
      ? String(r.image_urls)
          .split(/\n+/)
          .map((x) => x.trim())
          .filter(Boolean)
      : prev?.image_urls || [],
    duration_sec: r.duration ?? prev?.duration_sec ?? null,
    video_url: String(r.video_play_url || prev?.video_url || ""),
    account_scope: resolvedScope,
    ...(typeof params.isAdSample === "boolean"
      ? { is_ad_sample: params.isAdSample }
      : prev?.is_ad_sample !== undefined
        ? { is_ad_sample: prev.is_ad_sample }
        : {}),
    ...(typeof params.brandName === "string"
      ? { brand_name: params.brandName.trim() }
      : prev?.brand_name
        ? { brand_name: prev.brand_name }
        : {}),
    updated_at: nowIso
  }

  const nextNotes = [...notes]
  if (idx >= 0) nextNotes[idx] = entry
  else nextNotes.push(entry)
  await chrome.storage.local.set({ [STORAGE_NOTES_KEY]: nextNotes })

  return {
    kind: "note",
    id: key,
    action: idx >= 0 ? "updated" : "added",
    accountScope: resolvedScope,
    dataDir: "browser://local",
    recent: buildStandaloneRecentList(nextNotes, creators, 8)
  }
}

export async function saveStandaloneCreator(params: {
  record: XhsBloggerRecord
  accountScope: string
}): Promise<SaveClipResult> {
  const [notes, creators, scopes] = await Promise.all([readNotes(), readCreators(), getStandaloneScopes()])
  const r = params.record
  const uid = extractCreatorIdFromAny(r.user_id, r.url)
  const key = uid ? `creator:${uid}` : `creator:${Date.now()}`
  const profileUrl = String(r.url || (uid ? `https://www.xiaohongshu.com/user/profile/${uid}` : "")).trim()
  const idx = creators.findIndex((c) => c.id === key || (uid && c.platform_uid === uid))
  const prev = idx >= 0 ? creators[idx] : undefined

  const requestedScope = String(params.accountScope || "").trim()
  const resolvedScope =
    requestedScope && requestedScope !== "auto" && requestedScope !== "自动"
      ? requestedScope
      : prev?.account_scope || scopes[0] || "默认分组"

  const nowIso = new Date().toISOString()
  const entry: StandaloneCreatorEntry = {
    id: key,
    platform: "xiaohongshu",
    platform_uid: uid || key.replace(/^creator:/, ""),
    profile_url: profileUrl,
    pgy_url: String(r.pgy_url || prev?.pgy_url || ""),
    name: String(r.nickname || prev?.name || ""),
    cover_url: String(r.avatar || prev?.cover_url || ""),
    xhs_id: String(r.red_id || prev?.xhs_id || ""),
    gender: String(r.gender || prev?.gender || ""),
    ip_location: String(r.ip_location || prev?.ip_location || ""),
    bio: String(r.desc || prev?.bio || ""),
    fans_count: r.fans_count ?? prev?.fans_count ?? null,
    likes_saves_count: r.interaction_count ?? prev?.likes_saves_count ?? null,
    following_count: r.follows_count ?? prev?.following_count ?? null,
    account_scope: resolvedScope,
    captured_at: r.collected_at ? isoFromMs(r.collected_at) : nowIso,
    updated_at: nowIso
  }

  const nextCreators = [...creators]
  if (idx >= 0) nextCreators[idx] = entry
  else nextCreators.push(entry)
  await chrome.storage.local.set({ [STORAGE_CREATORS_KEY]: nextCreators })

  return {
    kind: "creator",
    id: key,
    action: idx >= 0 ? "updated" : "added",
    accountScope: resolvedScope,
    dataDir: "browser://local",
    recent: buildStandaloneRecentList(notes, nextCreators, 8)
  }
}

export async function exportStandaloneSnapshot(): Promise<{
  notes: StandaloneNoteEntry[]
  creators: StandaloneCreatorEntry[]
  notesCsv: string
  creatorsCsv: string
}> {
  const [notes, creators] = await Promise.all([readNotes(), readCreators()])

  const csvCell = (val: unknown): string => {
    const s = val === null || val === undefined ? "" : Array.isArray(val) ? val.join(" ") : String(val)
    return `"${s.replace(/"/g, '""')}"`
  }

  const noteRecords = notes.map<XhsNoteRecord>((n) => ({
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
  }))

  const csvCopyPrefs = {
    ...DEFAULT_COPY_PREFS,
    format: "csv" as const,
    skipHeader: true
  }

  const noteHeader = ["分库标签", ...NOTE_COLUMNS.map((c) => c.name)].map(csvCell).join(",")
  const noteRows = noteRecords.map((rec, i) => {
    const rawRow = formatRecordForCopy({
      record: rec,
      columns: NOTE_COLUMNS,
      selectedKeys: NOTE_COLUMNS.map((c) => c.key),
      prefs: csvCopyPrefs
    })
    return `${csvCell(notes[i]?.account_scope || "")},${rawRow}`
  })

  const creatorHeader = ["分库标签", ...BLOGGER_COLUMNS.map((c) => c.name)].map(csvCell).join(",")
  const creatorRows = creators.map((c) => {
    const rec: XhsBloggerRecord = {
      user_id: c.platform_uid,
      url: c.profile_url,
      pgy_url: c.pgy_url,
      nickname: c.name,
      avatar: c.cover_url,
      red_id: c.xhs_id,
      fans_count: c.fans_count,
      gender: (c.gender === "男" || c.gender === "女" ? c.gender : "") as XhsBloggerRecord["gender"],
      desc: c.bio,
      interaction_count: c.likes_saves_count,
      follows_count: c.following_count,
      ip_location: c.ip_location,
      collected_at: c.captured_at ? Date.parse(c.captured_at) || Date.now() : Date.now()
    }
    const rawRow = formatRecordForCopy({
      record: rec,
      columns: BLOGGER_COLUMNS,
      selectedKeys: BLOGGER_COLUMNS.map((col) => col.key),
      prefs: csvCopyPrefs
    })
    return `${csvCell(c.account_scope || "")},${rawRow}`
  })

  return {
    notes,
    creators,
    notesCsv: `\uFEFF${[noteHeader, ...noteRows].join("\n")}\n`,
    creatorsCsv: `\uFEFF${[creatorHeader, ...creatorRows].join("\n")}\n`
  }
}

export async function clearStandaloneStore(): Promise<void> {
  await chrome.storage.local.remove([STORAGE_NOTES_KEY, STORAGE_CREATORS_KEY])
}
