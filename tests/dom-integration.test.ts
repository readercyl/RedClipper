// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f0?xsec_token=t1" }
import { beforeEach, describe, expect, it, vi } from "vitest"

describe("content & main-bridge integration on XHS DOM", () => {
  beforeEach(() => {
    vi.resetModules()
    document.body.innerHTML = ""
  })

  it("extracts full note data from __INITIAL_STATE__ through main-bridge postMessage", async () => {
    ;(window as unknown as Record<string, unknown>).__INITIAL_STATE__ = {
      note: {
        noteDetailMap: {
          "6a9d6e5700000000250376f0": {
            note: {
              note_id: "6a9d6e5700000000250376f0",
              type: "normal",
              title: "DOM集成测试笔记",
              desc: "正文 #AI[话题]#",
              time: 1765958400000,
              interact_info: { liked_count: "200", collected_count: "100", comment_count: "20", share_count: "5" },
              user: { user_id: "5e539a000000000001008331", nickname: "测试作者" },
              image_list: [
                { url_default: "https://sns-webpic-qc.xhscdn.com/2026/a/01e!nd" },
                { url_default: "https://sns-webpic-qc.xhscdn.com/2026/a/02e!nd" }
              ]
            }
          }
        }
      }
    }

    await import("../src/injected/main-bridge")

    const response = await new Promise<Record<string, unknown>>((resolve) => {
      const handler = (event: MessageEvent) => {
        const d = event.data as Record<string, unknown> | null
        if (d && d.channel === "REDCLIPPER_BRIDGE_V1" && d.direction === "to-isolated" && d.requestId === "req-1") {
          window.removeEventListener("message", handler)
          resolve(d)
        }
      }
      window.addEventListener("message", handler)
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            channel: "REDCLIPPER_BRIDGE_V1",
            direction: "to-main",
            requestId: "req-1",
            action: "EXTRACT_NOTE",
            payload: { includeBlogger: false }
          },
          origin: window.location.origin,
          source: window
        })
      )
    })

    expect(response.ok).toBe(true)
    const data = response.data as Record<string, unknown>
    expect(data.note_id).toBe("6a9d6e5700000000250376f0")
    expect(data.type).toBe("图文")
    expect(data.image_count).toBe(2)
    expect(data.liked_count).toBe(200)
  })
})
