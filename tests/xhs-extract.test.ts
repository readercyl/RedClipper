import { describe, expect, it } from "vitest"
import {
  buildXhsImageUrl,
  extractBloggerRecord,
  extractNoteRecord,
  normalizeXhsIdFromUrl,
  parseCountValue,
  unwrapVueState
} from "../src/shared/xhs-extract"

describe("xhs-extract", () => {
  it("unwraps Vue 3 reactive refs cleanly", () => {
    const raw = {
      userPageData: {
        __v_isRef: true,
        _rawValue: { basic_info: { nickname: "青城 AI" } }
      }
    }
    expect(unwrapVueState(raw)).toEqual({
      userPageData: { basic_info: { nickname: "青城 AI" } }
    })
  })

  it("parses Chinese and shorthand metric strings", () => {
    expect(parseCountValue("1.2万")).toBe(12000)
    expect(parseCountValue("3.5k+")).toBe(3500)
    expect(parseCountValue("2,450")).toBe(2450)
    expect(parseCountValue("—")).toBeNull()
  })

  it("strips watermark suffixes from image URLs", () => {
    const url = buildXhsImageUrl(
      { url_default: "http://sns-webpic-qc.xhscdn.com/20261218/abc/01e6a!nd_dft_wlteh_jpg_3" },
      "jpg"
    )
    expect(url).toBe("https://sns-img-bd.xhscdn.com/01e6a?imageView2/format/jpg")
  })

  it("detects note and creator URLs", () => {
    expect(
      normalizeXhsIdFromUrl("https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f0?xsec_token=abc")
    ).toEqual({ kind: "note", id: "6a9d6e5700000000250376f0" })
    expect(
      normalizeXhsIdFromUrl("https://www.xiaohongshu.com/user/profile/5e539a000000000001008331")
    ).toEqual({ kind: "creator", id: "5e539a000000000001008331" })
  })

  it("extracts streamlined 20-field note record and 13-field blogger record cleanly", () => {
    const rawNote = {
      note_id: "6a9d6e5700000000250376f0",
      type: "video",
      title: "一句话讲清楚AI工作流",
      desc: "实操演示 #AI工具[话题]# #工作流[话题]#",
      time: 1765958400000,
      tag_list: [{ type: "topic", name: "AI工具" }, { type: "topic", name: "工作流" }],
      interact_info: {
        liked_count: "1.5万",
        collected_count: "8600",
        comment_count: "320",
        share_count: "410"
      },
      user: {
        user_id: "5e539a000000000001008331",
        nickname: "示例博主",
        xsec_token: "tok123"
      },
      image_list: [{ url_default: "https://sns-webpic-qc.xhscdn.com/2026/cover01!nd_dft" }],
      video: {
        consumer: { origin_video_key: "stream/test-video-key" },
        capa: { duration: 42 },
        media: { stream: { h264: [{ master_url: "https://fallback.example/v.mp4", width: 1080, height: 1920, audio_bitrate: 128 }] } }
      }
    }
    const rawBlogger = {
      basic_info: {
        nickname: "示例博主",
        red_id: "demo_red_1",
        desc: "专注AI工具",
        gender: 1,
        ip_location: "广东",
        images: "https://sns-avatar-qc.xhscdn.com/avatar/a.jpg"
      },
      interactions: [
        { type: "fans", count: "15.9万" },
        { type: "interaction", count: "53.6万" },
        { type: "follows", count: "120" }
      ]
    }

    const note = extractNoteRecord({
      rawNote,
      noteId: "6a9d6e5700000000250376f0",
      pageUrl: "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f0?xsec_token=abc",
      collectedAt: 1765965600000
    })

    expect(note.note_id).toBe("6a9d6e5700000000250376f0")
    expect(note.type).toBe("视频")
    expect(note.liked_count).toBe(15000)
    expect(note.share_count).toBe(410)
    expect(note["user.user_id"]).toBe("5e539a000000000001008331")
    expect(note["user.nickname"]).toBe("示例博主")
    expect(note.duration).toBe(42)
    expect(note.video_play_url).toBe("https://sns-video-bd.xhscdn.com/stream/test-video-key")

    const blogger = extractBloggerRecord({
      rawBlogger,
      userId: "5e539a000000000001008331",
      pageUrl: "https://www.xiaohongshu.com/user/profile/5e539a000000000001008331",
      collectedAt: 1765965600000
    })

    expect(blogger.pgy_url).toBe("https://pgy.xiaohongshu.com/solar/pre-trade/blogger-detail/5e539a000000000001008331")
    expect(blogger.red_id).toBe("demo_red_1")
    expect(blogger.gender).toBe("女")
    expect(blogger.fans_count).toBe(159000)
    expect(blogger.follows_count).toBe(120)
    expect(blogger.interaction_count).toBe(536000)
    expect(blogger.ip_location).toBe("广东")
  })

  it("extracts camelCase __INITIAL_STATE__ note covers, image counts, and video streams", () => {
    const camelNote = {
      noteId: "6adda229000000002403629e",
      type: "video",
      title: "5个神级Skill，装完Codex直接开挂！",
      desc: "实操 #Codex[话题]#",
      time: 1792909865000,
      interactInfo: {
        likedCount: "2万",
        collectedCount: "4万",
        commentCount: "617",
        shareCount: "4714"
      },
      user: {
        userId: "67470b570000000001000e8f",
        nickname: "老麦不废话",
        xsecToken: "tok_camel"
      },
      imageList: [
        {
          urlDefault: "http://sns-webpic-qc.xhscdn.com/20261218/abc/1040g008abc!nd_dft_wlteh_jpg_3",
          infoList: [{ imageScene: "WB_DFT", url: "http://sns-webpic-qc.xhscdn.com/20261218/abc/1040g008abc!nd_dft_wlteh_jpg_3" }]
        }
      ],
      video: {
        consumer: { originVideoKey: "stream/camel-video-key" },
        capa: { duration: 122 },
        media: {
          stream: {
            h264: [{ masterUrl: "https://sns-video-bd.xhscdn.com/fallback.mp4", width: 1080, height: 1920, audioBitrate: 128 }]
          }
        }
      }
    }

    const res = extractNoteRecord({
      rawNote: camelNote,
      noteId: "6adda229000000002403629e",
      pageUrl: "https://www.xiaohongshu.com/explore/6adda229000000002403629e"
    })

    expect(res.note_cover).toBe("https://sns-img-bd.xhscdn.com/1040g008abc?imageView2/format/jpg")
    expect(res.video_play_url).toBe("https://sns-video-bd.xhscdn.com/stream/camel-video-key")
    expect(res.share_count).toBe(4714)

    const imgNote = extractNoteRecord({
      rawNote: {
        noteId: "6a9d6e5700000000250376f9",
        type: "normal",
        title: "图文测试",
        imageList: [
          { urlDefault: "https://sns-webpic-qc.xhscdn.com/2026/a/01e!nd" },
          { urlDefault: "https://sns-webpic-qc.xhscdn.com/2026/a/02e!nd" }
        ]
      },
      pageUrl: "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f9"
    })
    expect(imgNote.type).toBe("图文")
    expect(imgNote.image_count).toBe(2)
    expect(imgNote.image_urls.split("\n")).toHaveLength(2)
  })
})
