import { describe, expect, it } from "vitest"
import {
  BLOGGER_COLUMNS,
  DEFAULT_COPY_PREFS,
  DEFAULT_PREFS,
  NOTE_COLUMNS,
  formatContentTopics,
  formatDurationValue,
  formatNumberValue,
  formatRecordForCopy
} from "../src/shared/fields"
import { applyBridgeConfigToPreferences, mergePreferences } from "../src/shared/prefs"
import type { XhsBloggerRecord, XhsNoteRecord } from "../src/shared/types"

describe("fields & formatters", () => {
  it("exposes streamlined 20 note columns and 13 blogger columns", () => {
    expect(NOTE_COLUMNS).toHaveLength(20)
    expect(BLOGGER_COLUMNS).toHaveLength(13)
  })

  it("formats numbers, durations, and content topics cleanly", () => {
    expect(formatNumberValue(12500, "wanSuffix")).toBe("1.25w")
    expect(formatDurationValue(83, "human")).toBe("1分23秒")
    expect(formatDurationValue(83, "clock")).toBe("00:01:23")
    expect(formatContentTopics("测试 #AI[话题]# #工具[话题]#", "normalizeTopics")).toBe("测试 #AI #工具")
    expect(formatContentTopics("测试 #AI[话题]# #工具[话题]#", "removeTopics")).toBe("测试")
  })

  it("formats default key-value lines, JSON, CSV and TSV", () => {
    const sample: XhsBloggerRecord = {
      user_id: "5e539a000000000001008331",
      url: "https://www.xiaohongshu.com/user/profile/5e539a000000000001008331",
      pgy_url: "https://pgy.xiaohongshu.com/solar/pre-trade/blogger-detail/5e539a000000000001008331",
      nickname: "测试博主,AI",
      avatar: "https://img.example/a.jpg",
      red_id: "red123",
      fans_count: 15000,
      gender: "男",
      desc: "第一行\n第二行",
      interaction_count: 60000,
      follows_count: 50,
      ip_location: "北京",
      collected_at: 1765965600000
    }

    const kv = formatRecordForCopy({
      record: sample,
      columns: BLOGGER_COLUMNS,
      selectedKeys: ["user_id", "nickname", "fans_count"],
      prefs: DEFAULT_COPY_PREFS
    })
    expect(kv).toBe("博主ID：5e539a000000000001008331\n博主昵称：测试博主,AI\n粉丝数：15000")

    const csv = formatRecordForCopy({
      record: sample,
      columns: BLOGGER_COLUMNS,
      selectedKeys: ["user_id", "nickname", "desc"],
      prefs: { ...DEFAULT_COPY_PREFS, format: "csv", skipHeader: true }
    })
    expect(csv).toBe('5e539a000000000001008331,"测试博主,AI","第一行\n第二行"')

    const tsv = formatRecordForCopy({
      record: sample,
      columns: BLOGGER_COLUMNS,
      selectedKeys: ["user_id", "desc"],
      prefs: { ...DEFAULT_COPY_PREFS, format: "tsv", skipHeader: true }
    })
    expect(tsv).toBe("5e539a000000000001008331\t第一行 第二行")

    const noteSample = {
      note_id: "6a9d6e5700000000250376f0",
      url: "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f0",
      type: "视频",
      title: "测试笔记",
      content: "正文",
      tag_list: ["AI"],
      liked_count: 100,
      collected_count: 50,
      comment_count: 10,
      share_count: 5,
      create_time: 1765958400000,
      "user.user_id": "5e539a000000000001008331",
      "user.url": "https://www.xiaohongshu.com/user/profile/5e539a000000000001008331",
      "user.nickname": "测试博主",
      image_count: null,
      note_cover: "https://img.example/c.jpg",
      image_urls: "",
      duration: 65,
      video_play_url: "https://vid.example/v.mp4",
      collected_at: 1765965600000
    } satisfies XhsNoteRecord

    const jsonOut = JSON.parse(
      formatRecordForCopy({
        record: noteSample,
        columns: NOTE_COLUMNS,
        selectedKeys: ["note_id", "duration", "liked_count"],
        prefs: { ...DEFAULT_COPY_PREFS, format: "json", jsonUseRawValue: true }
      })
    )
    expect(jsonOut).toEqual({
      笔记ID: "6a9d6e5700000000250376f0",
      笔记视频时长: 65,
      点赞量: 100
    })
  })

  it("merges CLI bridge preferences and custom default scope cleanly", () => {
    const synced = applyBridgeConfigToPreferences(DEFAULT_PREFS, {
      default_scope: "青城实测",
      preferences: {
        autoFetchBloggerForNote: false,
        copy: {
          format: "json",
          numberMode: "wan"
        }
      }
    })
    expect(synced.defaultScope).toBe("青城实测")
    expect(synced.autoFetchBloggerForNote).toBe(false)
    expect(synced.copy.format).toBe("json")
    expect(synced.copy.numberMode).toBe("wan")
    expect(synced.copy.noteFields).toEqual(DEFAULT_COPY_PREFS.noteFields)
  })

  it("defaults autoFetchBloggerForNote to false and prunes legacy removed field keys", () => {
    expect(DEFAULT_PREFS.autoFetchBloggerForNote).toBe(false)
    expect(mergePreferences(undefined).autoFetchBloggerForNote).toBe(false)
    expect(mergePreferences({}).autoFetchBloggerForNote).toBe(false)
    expect(mergePreferences({ autoFetchBloggerForNote: true }).autoFetchBloggerForNote).toBe(true)

    const migrated = mergePreferences({
      copy: {
        noteFields: ["note_id", "update_time", "create_date", "user.red_id", "video_transcript", "share_count"],
        bloggerFields: ["user_id", "profession_tag", "college_tag", "gender", "follows_count"]
      }
    })
    expect(migrated.copy.noteFields).toEqual(["note_id", "share_count"])
    expect(migrated.copy.bloggerFields).toEqual(["user_id", "gender", "follows_count"])
  })
})
