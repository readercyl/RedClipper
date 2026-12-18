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

  it("emits URL_CHANGE on MAIN pushState and keeps RedClipper visible across XHS pages", async () => {
    ;(globalThis as unknown as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: async () => ({}),
          set: async () => {}
        }
      },
      runtime: {
        sendMessage: async (msg: Record<string, unknown>) => {
          if (msg.type === "BRIDGE_STATUS") {
            return {
              ok: true,
              data: {
                connected: true,
                mode: "workbench",
                availableScopes: ["青城 AI", "青城 AIGC"],
                notesCount: 10,
                creatorsCount: 2,
                recent: []
              }
            }
          }
          if (msg.type === "LOOKUP_ITEM") {
            return { ok: true, data: { exists: false, id: "xhs:6a9d6e5700000000250376f0" } }
          }
          return { ok: true }
        },
        onMessage: { addListener: () => {} }
      }
    }

    await import("../src/injected/main-bridge")
    await import("../src/content/index")

    // Browse page (/explore) always shows floating RedClipper dock
    history.pushState({}, "", "/explore")
    await new Promise((r) => setTimeout(r, 120))
    const dockHost = document.querySelector('[data-redclipper-bar="dock"]')
    expect(dockHost).not.toBeNull()

    // Even when #noteContainer/.note-content exists, mount at fixed top-right instead of inside note body
    document.body.innerHTML = `<div id="noteContainer"><div class="interaction-container"><div class="note-content">正文</div></div></div>`
    history.pushState({}, "", "/explore/6a9d6e5700000000250376f0")
    await new Promise((r) => setTimeout(r, 120))
    const noteHost = document.querySelector('[data-redclipper-bar="note"]')
    expect(noteHost).not.toBeNull()
    expect(noteHost?.parentElement).toBe(document.body)
    expect(noteHost?.shadowRoot?.querySelector(".rc-wrap.floating")).not.toBeNull()
    expect(noteHost?.shadowRoot?.querySelector("style")?.textContent).toContain("top: 12px; right: 20px;")
    expect(noteHost?.shadowRoot?.querySelector("style")?.textContent).toContain("top: calc(100% + 6px); bottom: auto;")
  })
})
