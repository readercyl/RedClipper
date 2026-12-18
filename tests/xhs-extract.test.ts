import { describe, expect, it } from "vitest"
import {
  buildXhsImageUrl,
  extractBloggerRecord,
  extractNoteRecord,
  normalizeXhsIdFromUrl,
  parseCountValue,
  parseWebVtt,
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

  it("extracts full 29-field note record including enriched blogger metrics", () => {
    const rawNote = {
      note_id: "6a9d6e5700000000250376f0",
      type: "video",
      title: "一句话讲清楚AI工作流",
      desc: "实操演示 #AI工具[话题]# #工作流[话题]#",
      time: 1765958400000,
      last_update_time: 1765962000000,
      ip_location: "广东",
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
        media: { stream: { h264: [{ master_url: "https://fallback.example/v.mp4", width: 1080, height: 1920, audio_bitrate: 128 }] } },
        subtitles: { source: [{ url: "https://sub.example/caption.vtt" }] }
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
      ],
      tags: [
        { tag_type: "profession", name: "程序员" },
        { tag_type: "location", name: "深圳" },
        { tag_type: "info", name: "天秤座" },
        { tag_type: "college", name: "示例大学" }
      ]
    }

    const note = extractNoteRecord({
      rawNote,
      rawBlogger,
      noteId: "6a9d6e5700000000250376f0",
      pageUrl: "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f0?xsec_token=abc",
      videoTranscript: parseWebVtt("WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\n第一句字幕\n"),
      collectedAt: 1765965600000
    })

    expect(note.note_id).toBe("6a9d6e5700000000250376f0")
    expect(note.type).toBe("视频")
    expect(note.liked_count).toBe(15000)
    expect(note.share_count).toBe(410)
    expect(note["user.red_id"]).toBe("demo_red_1")
    expect(note["user.fans_count"]).toBe(159000)
    expect(note["user.interaction_count"]).toBe(536000)
    expect(note.duration).toBe(42)
    expect(note.video_play_url).toBe("https://sns-video-bd.xhscdn.com/stream/test-video-key")
    expect(note.video_transcript).toBe("第一句字幕")
    expect(note.video_subtitle_url).toBe("https://sub.example/caption.vtt")

    const blogger = extractBloggerRecord({
      rawBlogger,
      userId: "5e539a000000000001008331",
      pageUrl: "https://www.xiaohongshu.com/user/profile/5e539a000000000001008331",
      searchNoteCount: 88,
      collectedAt: 1765965600000
    })

    expect(blogger.pgy_url).toBe("https://pgy.xiaohongshu.com/solar/pre-trade/blogger-detail/5e539a000000000001008331")
    expect(blogger.gender).toBe("女")
    expect(blogger.fans_count).toBe(159000)
    expect(blogger.follows_count).toBe(120)
    expect(blogger.profession_tag).toBe("程序员")
    expect(blogger.location_tag).toBe("深圳")
    expect(blogger.birthday_tag).toBe("天秤座")
    expect(blogger.college_tag).toBe("示例大学")
    expect(blogger.note_count).toBe(88)
  })

  it("extracts camelCase __INITIAL_STATE__ note covers, video streams, ipLocation, and blogger fields", () => {
    const camelNote = {
      noteId: "6adda229000000002403629e",
      type: "video",
      title: "5个神级Skill，装完Codex直接开挂！",
      desc: "实操 #Codex[话题]#",
      time: 1792909865000,
      lastUpdateTime: 1792910000000,
      ipLocation: "广东",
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
    const camelBlogger = {
      basicInfo: {
        nickname: "老麦不废话",
        redId: "laomai_ai",
        desc: "专注AI提效",
        ipLocation: "广东",
        gender: 0
      },
      interactions: [
        { type: "fans", count: "5.2万" },
        { type: "interaction", count: "20万" }
      ],
      tags: [{ tagType: "profession", name: "产品经理" }]
    }

    const res = extractNoteRecord({
      rawNote: camelNote,
      rawBlogger: camelBlogger,
      noteId: "6adda229000000002403629e",
      pageUrl: "https://www.xiaohongshu.com/explore/6adda229000000002403629e"
    })

    expect(res.note_cover).toBe("https://sns-img-bd.xhscdn.com/1040g008abc?imageView2/format/jpg")
    expect(res.video_play_url).toBe("https://sns-video-bd.xhscdn.com/stream/camel-video-key")
    expect(res.ip_location).toBe("广东")
    expect(res.update_time).toBe(1792910000000)
    expect(res["user.red_id"]).toBe("laomai_ai")
    expect(res["user.fans_count"]).toBe(52000)
    expect(res["user.interaction_count"]).toBe(200000)
    expect(res["user.desc"]).toBe("专注AI提效")
  })
})
