import { beforeEach, describe, expect, it } from "vitest"
import {
  clearStandaloneStore,
  exportStandaloneSnapshot,
  getStandaloneSummary,
  lookupStandaloneItem,
  saveStandaloneCreator,
  saveStandaloneNote,
  setStandaloneScopes
} from "../src/shared/local-store"
import type { XhsBloggerRecord, XhsNoteRecord } from "../src/shared/types"

describe("standalone browser local store", () => {
  const mem = new Map<string, unknown>()

  beforeEach(() => {
    mem.clear()
    ;(globalThis as unknown as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: async (keys?: string | string[] | null) => {
            if (!keys) return Object.fromEntries(mem.entries())
            const list = Array.isArray(keys) ? keys : [keys]
            const out: Record<string, unknown> = {}
            for (const k of list) {
              if (mem.has(k)) out[k] = mem.get(k)
            }
            return out
          },
          set: async (obj: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(obj)) mem.set(k, v)
          },
          remove: async (keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys]
            for (const k of list) mem.delete(k)
          }
        }
      }
    }
  })

  it("saves, looks up, exports CSV/JSON, and clears notes & creators without native host", async () => {
    const scopes = await setStandaloneScopes(["主号", " 副号 ", "auto", "主号"])
    expect(scopes).toEqual(["主号", "副号"])

    const note: XhsNoteRecord = {
      note_id: "6a9d6e5700000000250376f9",
      url: "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f9",
      type: "图文",
      title: '独立模式测试 "引用" 笔记',
      content: "正文 #效率[话题]#",
      tag_list: ["效率"],
      liked_count: 320,
      collected_count: 150,
      comment_count: 12,
      share_count: 8,
      create_time: 1765958400000,
      "user.user_id": "5e539a000000000001008339",
      "user.url": "https://www.xiaohongshu.com/user/profile/5e539a000000000001008339",
      "user.nickname": "独立测试作者",
      image_count: 3,
      note_cover: "https://sns-img-bd.xhscdn.com/c.jpg",
      image_urls: "https://sns-img-bd.xhscdn.com/1.jpg\nhttps://sns-img-bd.xhscdn.com/2.jpg",
      duration: null,
      video_play_url: "",
      collected_at: 1765965600000
    }

    const res1 = await saveStandaloneNote({ record: note, accountScope: "auto", isAdSample: true, brandName: "DemoBrand" })
    expect(res1.action).toBe("added")
    expect(res1.accountScope).toBe("主号")
    expect(res1.dataDir).toBe("browser://local")

    const lk = await lookupStandaloneItem("note", "6a9d6e5700000000250376f9")
    expect(lk.exists).toBe(true)
    expect(lk.isAdSample).toBe(true)
    expect(lk.brandName).toBe("DemoBrand")

    const creator: XhsBloggerRecord = {
      user_id: "5e539a000000000001008339",
      url: "https://www.xiaohongshu.com/user/profile/5e539a000000000001008339",
      pgy_url: "https://pgy.xiaohongshu.com/solar/pre-trade/blogger-detail/5e539a000000000001008339",
      nickname: "独立测试作者",
      avatar: "https://sns-avatar-qc.xhscdn.com/a.jpg",
      red_id: "demo999",
      fans_count: 15000,
      gender: "女",
      desc: "简介",
      interaction_count: 45000,
      follows_count: 30,
      ip_location: "上海",
      collected_at: 1765965600000
    }
    const cres = await saveStandaloneCreator({ record: creator, accountScope: "副号" })
    expect(cres.action).toBe("added")
    expect(cres.accountScope).toBe("副号")

    const summary = await getStandaloneSummary()
    expect(summary.notesCount).toBe(1)
    expect(summary.creatorsCount).toBe(1)
    expect(summary.recent.length).toBe(2)

    const exported = await exportStandaloneSnapshot()
    expect(exported.notes.length).toBe(1)
    expect(exported.creators.length).toBe(1)
    expect(exported.notesCsv.startsWith('\uFEFF"分库标签",')).toBe(true)
    expect(exported.notesCsv).toContain("6a9d6e5700000000250376f9")
    expect(exported.creatorsCsv).toContain("demo999")

    await clearStandaloneStore()
    const after = await getStandaloneSummary()
    expect(after.notesCount).toBe(0)
    expect(after.creatorsCount).toBe(0)
  })
})
