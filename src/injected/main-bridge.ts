import {
  extractBloggerRecord,
  extractNoteRecord,
  normalizeKeysToSnakeCase,
  normalizeXhsIdFromUrl,
  parseCountValue,
  unwrapVueState
} from "../shared/xhs-extract"
import { buildSignedXhsHeaders } from "./xhs-sign"

const CHANNEL = "REDCLIPPER_BRIDGE_V1"

interface BridgeState {
  notes: Map<string, Record<string, unknown>>
  bloggers: Map<string, Record<string, unknown>>
  bloggerNoteCounts: Map<string, number>
  lastKeyword: string
}

const cache: BridgeState = {
  notes: new Map(),
  bloggers: new Map(),
  bloggerNoteCounts: new Map(),
  lastKeyword: ""
}

function getWin(): Record<string, unknown> {
  return window as unknown as Record<string, unknown>
}

function tryJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const val = JSON.parse(raw) as unknown
    return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function ingestApiPayload(urlStr: string, payload: Record<string, unknown> | null, reqBody?: string): void {
  if (!payload) return
  let pathname = ""
  let searchParams: URLSearchParams | null = null
  try {
    const u = new URL(urlStr, location.origin)
    pathname = u.pathname
    searchParams = u.searchParams
  } catch {
    return
  }

  const data = (payload.data || payload) as Record<string, unknown>

  if (pathname === "/api/sns/web/v1/feed") {
    const items = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : []
    for (const item of items) {
      const card = (item?.note_card || item?.noteCard || item) as Record<string, unknown>
      const nid = String(card?.note_id || card?.noteId || item?.id || "").trim()
      if (nid && card && typeof card === "object") {
        cache.notes.set(nid, card)
      }
    }
    return
  }

  if (pathname === "/api/sns/web/v1/user/otherinfo") {
    const uid = String(searchParams?.get("target_user_id") || "").trim()
    if (uid && data && typeof data === "object" && (data.basic_info || data.basicInfo || data.interactions)) {
      cache.bloggers.set(uid, data)
    }
    return
  }

  if (pathname === "/api/sns/web/v1/search/notes") {
    if (reqBody) {
      const bodyObj = tryJsonParse(reqBody)
      if (bodyObj && typeof bodyObj.keyword === "string" && bodyObj.keyword.trim()) {
        cache.lastKeyword = bodyObj.keyword.trim()
      }
    }
    return
  }

  if (pathname === "/api/sns/web/v1/search/usersearch") {
    const users = Array.isArray(data.users) ? (data.users as Array<Record<string, unknown>>) : []
    for (const u of users) {
      const uid = String(u?.id || "").trim()
      const cnt = parseCountValue(u?.note_count)
      if (uid && cnt !== null) cache.bloggerNoteCounts.set(uid, cnt)
    }
  }
}

function installNetworkHooks(): void {
  const win = getWin()
  if (win.__redclipperHooked) return
  win.__redclipperHooked = true

  const origFetch = window.fetch
  if (typeof origFetch === "function") {
    window.fetch = async function (...args: Parameters<typeof fetch>): Promise<Response> {
      const res = await origFetch.apply(this, args)
      try {
        const reqUrl = typeof args[0] === "string" ? args[0] : (args[0] as Request)?.url || ""
        if (reqUrl.includes("/api/sns/web/")) {
          const ct = res.headers.get("content-type") || ""
          if (ct.includes("application/json")) {
            const reqBody = typeof args[1]?.body === "string" ? args[1].body : undefined
            void res
              .clone()
              .text()
              .then((t) => ingestApiPayload(reqUrl, tryJsonParse(t), reqBody))
              .catch(() => {})
          }
        }
      } catch {
        // Never disrupt host requests
      }
      return res
    }
  }

  const origOpen = XMLHttpRequest.prototype.open
  const origSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest & { _rcUrl?: string },
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    this._rcUrl = String(url || "")
    return (origOpen as (...a: unknown[]) => void).apply(this, [method, url, ...rest])
  }
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest & { _rcUrl?: string; _rcBody?: string },
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    if (this._rcUrl && this._rcUrl.includes("/api/sns/web/")) {
      if (typeof body === "string") this._rcBody = body
      this.addEventListener(
        "load",
        () => {
          try {
            if (this.responseType === "" || this.responseType === "text") {
              ingestApiPayload(this._rcUrl || "", tryJsonParse(this.responseText || ""), this._rcBody)
            }
          } catch {
            // ignore
          }
        },
        { once: true }
      )
    }
    return origSend.call(this, body)
  }
}

function readInitialState(): Record<string, unknown> | null {
  const win = getWin()
  const state = win.__INITIAL_STATE__
  if (!state || typeof state !== "object") return null
  return unwrapVueState(state as Record<string, unknown>)
}

function extractInitialStateFromHtml(html: string): Record<string, unknown> | null {
  const marker = "window.__INITIAL_STATE__="
  const idx = html.indexOf(marker)
  if (idx < 0) return null
  const slice = html.slice(idx + marker.length)
  const endScript = slice.indexOf("</script>")
  const raw = (endScript >= 0 ? slice.slice(0, endScript) : slice).trim().replace(/;+\s*$/, "")
  // SSR JSON sometimes emits `undefined` for empty fields
  const sanitized = raw.replace(/([:\[,]\s*)undefined\b/g, "$1null")
  return tryJsonParse(sanitized)
}

function readFallbackCoverFromDom(): string {
  try {
    const og =
      (document.querySelector('meta[property="og:image"], meta[name="og:image"]') as HTMLMetaElement | null)
        ?.content || ""
    if (og && og.startsWith("http")) return og.trim()

    const videoPoster = (document.querySelector("#noteContainer video") as HTMLVideoElement | null)?.poster || ""
    if (videoPoster && videoPoster.startsWith("http")) return videoPoster.trim()

    const xgPoster = document.querySelector("#noteContainer .xgplayer-poster") as HTMLElement | null
    const bgMatch = xgPoster?.style?.backgroundImage?.match(/url\(["']?(https?:\/\/[^"')]+)["']?\)/i)
    if (bgMatch?.[1]) return bgMatch[1].trim()

    const slideImg = document.querySelector(
      "#noteContainer .swiper-slide img, #noteContainer .note-slider-img img, #noteContainer .media-container img"
    ) as HTMLImageElement | null
    if (slideImg?.src && slideImg.src.startsWith("http")) return slideImg.src.trim()
  } catch {
    // ignore DOM fallback errors
  }
  return ""
}

function hasMediaInRawNote(note: Record<string, unknown> | null | undefined): boolean {
  if (!note || typeof note !== "object") return false
  const n = normalizeKeysToSnakeCase(note) as Record<string, unknown>
  const imgs = Array.isArray(n.image_list) ? n.image_list : []
  if (imgs.length > 0) return true
  const cover = n.cover as Record<string, unknown> | undefined
  return Boolean(cover && (cover.url_default || cover.url || cover.url_pre))
}

async function fetchSsrState(targetUrl: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(targetUrl, {
      credentials: "include",
      headers: { Accept: "text/html,application/xhtml+xml" }
    })
    if (!res.ok) return null
    const html = await res.text()
    return extractInitialStateFromHtml(html)
  } catch {
    return null
  }
}

async function fetchSignedWebApi(
  apiPathWithQuery: string,
  method: "GET" | "POST",
  bodyObj?: Record<string, unknown>
): Promise<Record<string, unknown> | null> {
  const win = getWin()
  const headers = buildSignedXhsHeaders(apiPathWithQuery, bodyObj, win)
  if (!headers) return null
  try {
    const baseUrl = location.hostname.includes("rednote.com")
      ? "https://webapi.rednote.com"
      : "https://edith.xiaohongshu.com"
    const res = await fetch(`${baseUrl}${apiPathWithQuery}`, {
      method,
      credentials: "include",
      headers,
      ...(method === "POST" && bodyObj ? { body: JSON.stringify(bodyObj) } : {})
    })
    if (!res.ok) return null
    const json = (await res.json()) as Record<string, unknown>
    if (json && json.success === false) return null
    return (json.data || json) as Record<string, unknown>
  } catch {
    return null
  }
}

function getCurrentSearchKeywords(): string[] {
  const out: string[] = []
  try {
    const q = new URL(location.href).searchParams.get("keyword")
    if (q && q.trim()) out.push(q.trim())
  } catch {
    // ignore
  }
  if (!out.length && cache.lastKeyword) out.push(cache.lastKeyword)
  return out
}

function mergeDefinedRecord(
  base: Record<string, unknown> | null | undefined,
  overlay: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  const b = base && typeof base === "object" && Object.keys(base).length > 0 ? base : null
  const o = overlay && typeof overlay === "object" && Object.keys(overlay).length > 0 ? overlay : null
  if (!b) return o ? { ...o } : null
  if (!o) return { ...b }
  const out: Record<string, unknown> = { ...b }
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null || v === "") continue
    if (Array.isArray(v) && v.length === 0 && Array.isArray(out[k]) && (out[k] as unknown[]).length > 0) continue
    out[k] = v
  }
  return out
}

function hasXhsSigning(): boolean {
  const win = getWin()
  return typeof win.mnsv2 === "function" || typeof win._webmsxyw === "function"
}

function isCreatorStateMatching(pageData: Record<string, unknown>, userId: string): boolean {
  const norm = normalizeKeysToSnakeCase(pageData) as Record<string, unknown>
  const basic = (norm.basic_info || {}) as Record<string, unknown>
  const stateUid = String(norm.user_id || basic.user_id || "").trim()
  return !stateUid || stateUid === userId
}

async function resolveRawNote(noteId: string, allowNetwork = true): Promise<Record<string, unknown> | null> {
  const state = readInitialState()
  const noteMap = ((state?.note as Record<string, unknown> | undefined)?.noteDetailMap ||
    {}) as Record<string, Record<string, unknown>>
  const rawStateNote = noteMap[noteId]?.note
  const fromState =
    rawStateNote && typeof rawStateNote === "object" ? (rawStateNote as Record<string, unknown>) : null
  const fromCache = cache.notes.get(noteId) || null
  let baseNote = mergeDefinedRecord(fromCache, fromState)

  if (!baseNote && allowNetwork) {
    if (hasXhsSigning()) {
      const sp = new URLSearchParams(location.search)
      const feedData = await fetchSignedWebApi("/api/sns/web/v1/feed", "POST", {
        source_note_id: noteId,
        image_formats: ["jpg", "webp", "avif"],
        extra: { need_body_topic: "1" },
        xsec_source: sp.get("xsec_source") || "pc_feed",
        xsec_token: sp.get("xsec_token") || ""
      })
      const feedItems = Array.isArray(feedData?.items) ? (feedData.items as Array<Record<string, unknown>>) : []
      const card = feedItems[0]?.note_card || feedItems[0]?.noteCard
      if (card && typeof card === "object") {
        baseNote = card as Record<string, unknown>
        cache.notes.set(noteId, baseNote)
      }
    } else {
      const ssr = await fetchSsrState(location.href)
      const ssrMap = ((ssr?.note as Record<string, unknown> | undefined)?.noteDetailMap ||
        {}) as Record<string, Record<string, unknown>>
      const ssrNote = ssrMap[noteId]?.note
      if (ssrNote && typeof ssrNote === "object") {
        baseNote = ssrNote as Record<string, unknown>
        cache.notes.set(noteId, baseNote)
      }
    }
  }

  if (baseNote && !hasMediaInRawNote(baseNote)) {
    const domCover = readFallbackCoverFromDom()
    if (domCover) {
      baseNote = { ...baseNote, cover: { url_default: domCover } }
    }
  }

  return baseNote
}

async function resolveRawBlogger(
  userId: string,
  profileUrlHint?: string,
  allowNetwork = true
): Promise<Record<string, unknown> | null> {
  const cached = cache.bloggers.get(userId)
  if (cached && Object.keys(cached).length > 0) return cached

  const state = readInitialState()
  const pathInfo = normalizeXhsIdFromUrl(location.href)
  if (pathInfo.kind === "creator" && pathInfo.id === userId) {
    const pageData = (state?.user as Record<string, unknown> | undefined)?.userPageData
    if (
      pageData &&
      typeof pageData === "object" &&
      Object.keys(pageData).length > 0 &&
      isCreatorStateMatching(pageData as Record<string, unknown>, userId)
    ) {
      cache.bloggers.set(userId, pageData as Record<string, unknown>)
      return pageData as Record<string, unknown>
    }
  }

  if (!allowNetwork) return null

  if (hasXhsSigning()) {
    const apiData = await fetchSignedWebApi(
      `/api/sns/web/v1/user/otherinfo?target_user_id=${encodeURIComponent(userId)}`,
      "GET"
    )
    if (apiData && (apiData.basic_info || apiData.basicInfo || apiData.interactions)) {
      cache.bloggers.set(userId, apiData)
      return apiData
    }
    return null
  }

  const targetUrl = profileUrlHint || `${location.origin}/user/profile/${userId}`
  const ssr = await fetchSsrState(targetUrl)
  const ssrPageData = (ssr?.user as Record<string, unknown> | undefined)?.userPageData
  if (ssrPageData && typeof ssrPageData === "object" && Object.keys(ssrPageData).length > 0) {
    cache.bloggers.set(userId, ssrPageData as Record<string, unknown>)
    return ssrPageData as Record<string, unknown>
  }
  return null
}

function isGuestSession(): boolean {
  const state = readInitialState()
  const userInfo = (state?.user as Record<string, unknown> | undefined)?.userInfo as
    | Record<string, unknown>
    | undefined
  return Boolean(userInfo?.guest)
}

function scrapeFallbackNoteFromDom(noteId: string): Record<string, unknown> | null {
  const container = document.querySelector("#noteContainer")
  if (!container) return null
  const title = (container.querySelector("#detail-title, .title")?.textContent || "").trim()
  const desc = (container.querySelector("#detail-desc, .desc")?.textContent || "").trim()
  const nickname = (container.querySelector(".author-wrapper .username, .info .name")?.textContent || "").trim()
  const authorHref =
    (container.querySelector(".author-wrapper a[href*='/user/profile/']") as HTMLAnchorElement | null)?.href || ""
  const authorIdMatch = /\/user\/profile\/([0-9a-zA-Z]{24})/.exec(authorHref)
  if (!title && !desc && !nickname) return null
  const domCover = readFallbackCoverFromDom()
  return {
    note_id: noteId,
    title,
    desc,
    type: container.querySelector("video") ? "video" : "normal",
    ...(domCover ? { cover: { url_default: domCover } } : {}),
    interact_info: {
      liked_count: (container.querySelector(".like-wrapper .count")?.textContent || "").trim(),
      collected_count: (container.querySelector(".collect-wrapper .count")?.textContent || "").trim(),
      comment_count: (container.querySelector(".chat-wrapper .count")?.textContent || "").trim()
    },
    user: {
      user_id: authorIdMatch ? authorIdMatch[1] : "",
      nickname
    }
  }
}

function scrapeFallbackBloggerFromDom(_userId: string): Record<string, unknown> | null {
  const root = document.querySelector("#userPageContainer")
  if (!root) return null
  const nickname = (root.querySelector(".user-name, .name")?.textContent || "").trim()
  const redText = (root.querySelector(".user-redId")?.textContent || "").replace(/^小红书号[:：\s]*/, "").trim()
  const ipText = (root.querySelector(".user-IP")?.textContent || "").replace(/^IP属地[:：\s]*/, "").trim()
  const desc = (root.querySelector(".user-desc")?.textContent || "").trim()
  const avatar = (root.querySelector(".avatar img, .user-avatar img") as HTMLImageElement | null)?.src || ""
  if (!nickname && !redText) return null

  const interactions: Array<{ type: string; count: string }> = []
  root.querySelectorAll(".user-interactions > div").forEach((box) => {
    const count = (box.querySelector(".count")?.textContent || "").trim()
    const label = (box.querySelector(".shows")?.textContent || box.textContent || "").trim()
    if (!count) return
    if (label.includes("关注")) interactions.push({ type: "follows", count })
    else if (label.includes("粉丝")) interactions.push({ type: "fans", count })
    else if (label.includes("获赞") || label.includes("收藏")) interactions.push({ type: "interaction", count })
  })

  return {
    basic_info: {
      nickname,
      red_id: redText,
      ip_location: ipText,
      desc,
      ...(avatar.startsWith("http") ? { images: avatar } : {})
    },
    ...(interactions.length ? { interactions } : {})
  }
}

async function handleBridgeCommand(action: string, payload: Record<string, unknown>): Promise<unknown> {
  if (action === "INSPECT_CURRENT_PAGE") {
    const info = normalizeXhsIdFromUrl(location.href)
    if (info.kind === "note") {
      const rawNote = (await resolveRawNote(info.id, false)) || scrapeFallbackNoteFromDom(info.id)
      if (!rawNote) {
        return {
          kind: "note",
          id: info.id,
          url: location.href,
          title: (document.querySelector("#detail-title")?.textContent || "").trim(),
          subtitle: "",
          ready: false,
          error: isGuestSession() ? "请先登录小红书账号" : "暂未读取到笔记详情"
        }
      }
      const note = extractNoteRecord({
        rawNote,
        noteId: info.id,
        pageUrl: location.href,
        searchKeywords: getCurrentSearchKeywords()
      })
      return {
        kind: "note",
        id: note.note_id,
        url: note.url,
        title: note.title || "无标题笔记",
        subtitle: `${note["user.nickname"] || "未知作者"} · ${note.type}`,
        ready: true
      }
    }
    if (info.kind === "creator") {
      const rawBlogger = (await resolveRawBlogger(info.id, location.href, false)) || scrapeFallbackBloggerFromDom(info.id)
      if (!rawBlogger) {
        return {
          kind: "creator",
          id: info.id,
          url: location.href,
          title: "",
          subtitle: "",
          ready: false,
          error: isGuestSession() ? "请先登录小红书账号" : "暂未读取到博主详情"
        }
      }
      const blogger = extractBloggerRecord({
        rawBlogger,
        userId: info.id,
        pageUrl: location.href
      })
      return {
        kind: "creator",
        id: blogger.user_id,
        url: blogger.url,
        title: blogger.nickname || "未知博主",
        subtitle: `${blogger.red_id || blogger.user_id}${blogger.fans_count !== null ? ` · ${blogger.fans_count} 粉` : ""}`,
        ready: true
      }
    }
    return {
      kind: "unsupported",
      id: "",
      url: location.href,
      title: document.title,
      subtitle: "请打开具体小红书笔记详情或博主主页",
      ready: false
    }
  }

  if (action === "EXTRACT_NOTE") {
    const noteId = String(payload.noteId || normalizeXhsIdFromUrl(location.href).id || "").trim()
    if (!noteId) throw new Error("未识别到当前小红书笔记 ID")
    const rawNote = (await resolveRawNote(noteId, true)) || scrapeFallbackNoteFromDom(noteId)
    if (!rawNote) {
      throw new Error(isGuestSession() ? "请先登录小红书账号后再采集" : "未获取到笔记数据，请刷新页面后重试")
    }
    let rawBlogger: Record<string, unknown> | null = null
    if (payload.includeBlogger === true) {
      const normalized = normalizeKeysToSnakeCase(rawNote) as Record<string, unknown>
      const userObj = (normalized.user || {}) as Record<string, unknown>
      const uid = String(userObj.user_id || "").trim()
      if (uid) {
        const token = String(userObj.xsec_token || normalized.xsec_token || "").trim()
        const hint = token
          ? `${location.origin}/user/profile/${uid}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_note`
          : `${location.origin}/user/profile/${uid}`
        rawBlogger = await resolveRawBlogger(uid, hint, true)
      }
    }
    return extractNoteRecord({
      rawNote,
      rawBlogger,
      noteId,
      pageUrl: location.href,
      searchKeywords: getCurrentSearchKeywords()
    })
  }

  if (action === "EXTRACT_CREATOR") {
    const userId = String(payload.userId || normalizeXhsIdFromUrl(location.href).id || "").trim()
    if (!userId) throw new Error("未识别到当前博主 ID")
    const rawBlogger = (await resolveRawBlogger(userId, location.href, true)) || scrapeFallbackBloggerFromDom(userId)
    if (!rawBlogger) {
      throw new Error(isGuestSession() ? "请先登录小红书账号后再采集" : "未获取到博主数据，请刷新页面后重试")
    }
    const state = readInitialState()
    const stateNotes = ((state?.user as Record<string, unknown> | undefined)?.notes || []) as unknown[]
    const firstPageNotes = Array.isArray(stateNotes[0]) ? (stateNotes[0] as unknown[]).length : 0
    const knownCount = cache.bloggerNoteCounts.get(userId) ?? null
    return extractBloggerRecord({
      rawBlogger,
      userId,
      pageUrl: location.href,
      searchNoteCount: knownCount ?? (firstPageNotes > 0 ? firstPageNotes : null),
      searchKeywords: getCurrentSearchKeywords()
    })
  }

  throw new Error(`未知桥接指令: ${action}`)
}

function installNavigationHooks(): void {
  const win = getWin()
  if (win.__redclipperNavHooked) return
  win.__redclipperNavHooked = true
  const notify = () => {
    window.postMessage(
      { channel: CHANNEL, direction: "to-isolated", event: "URL_CHANGE", href: location.href },
      location.origin
    )
  }
  for (const fn of ["pushState", "replaceState"] as const) {
    const orig = history[fn]
    history[fn] = function (...args: Parameters<typeof orig>) {
      const ret = orig.apply(this, args)
      notify()
      return ret
    }
  }
  window.addEventListener("popstate", notify)
  window.addEventListener("hashchange", notify)
}

installNetworkHooks()
installNavigationHooks()

const BRIDGE_MSG_KEY = "__redclipperMessageHandler"
const prevBridgeHandler = getWin()[BRIDGE_MSG_KEY] as ((event: MessageEvent) => void) | undefined
if (prevBridgeHandler) {
  window.removeEventListener("message", prevBridgeHandler)
}

const bridgeMessageHandler = (event: MessageEvent) => {
  if (event.source !== window || event.origin !== location.origin) return
  const msg = event.data as Record<string, unknown> | null
  if (!msg || msg.channel !== CHANNEL || msg.direction !== "to-main") return
  const requestId = String(msg.requestId || "")
  const action = String(msg.action || "")
  const payload = (msg.payload || {}) as Record<string, unknown>

  void handleBridgeCommand(action, payload)
    .then((data) => {
      window.postMessage(
        { channel: CHANNEL, direction: "to-isolated", requestId, ok: true, data },
        location.origin
      )
    })
    .catch((err: unknown) => {
      window.postMessage(
        {
          channel: CHANNEL,
          direction: "to-isolated",
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : "页面数据读取失败"
        },
        location.origin
      )
    })
}

getWin()[BRIDGE_MSG_KEY] = bridgeMessageHandler
window.addEventListener("message", bridgeMessageHandler)
