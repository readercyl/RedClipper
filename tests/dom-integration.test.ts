// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.xiaohongshu.com/explore/6a9d6e5700000000250376f0?xsec_token=t1" }
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

describe("content & main-bridge integration on XHS DOM", () => {
  const origPostMessage = window.postMessage.bind(window)

  beforeEach(() => {
    vi.resetModules()
    document.body.innerHTML = ""
    delete (window as unknown as Record<string, unknown>).__INITIAL_STATE__
    window.postMessage = ((message: unknown, targetOrigin?: string | WindowPostMessageOptions) => {
      const origin =
        typeof targetOrigin === "string"
          ? targetOrigin === "*"
            ? window.location.origin
            : targetOrigin
          : targetOrigin?.targetOrigin || window.location.origin
      if (origin && origin !== window.location.origin) return
      setTimeout(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: message,
            origin: window.location.origin,
            source: window
          })
        )
      }, 0)
    }) as typeof window.postMessage
  })

  afterEach(() => {
    window.postMessage = origPostMessage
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
                mode: "folder",
                availableScopes: ["主号", "副号"],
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
    const dockPill = dockHost?.shadowRoot?.querySelector("#rc-dock-pill") as HTMLButtonElement | null
    const dockCard = dockHost?.shadowRoot?.querySelector("#rc-dock-card") as HTMLElement | null
    const dockHint = dockHost?.shadowRoot?.querySelector(".rc-dock-hint") as HTMLElement | null
    expect(dockPill).not.toBeNull()
    expect(dockCard?.classList.contains("open")).toBe(false)

    // Opening dock card, clicking inside stays open, clicking blank area or stopPropagation element closes it
    dockPill?.click()
    expect(dockCard?.classList.contains("open")).toBe(true)
    dockHint?.click()
    expect(dockCard?.classList.contains("open")).toBe(true)

    const blankBtn = document.createElement("div")
    blankBtn.addEventListener("click", (e) => e.stopPropagation())
    document.body.appendChild(blankBtn)
    blankBtn.click()
    expect(dockCard?.classList.contains("open")).toBe(false)

    // Pill toggle still works cleanly after outside dismiss, and Escape also closes
    dockPill?.click()
    expect(dockCard?.classList.contains("open")).toBe(true)
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    expect(dockCard?.classList.contains("open")).toBe(false)

    // Even when #noteContainer/.note-content exists, mount compact single-row bar at fixed top-right
    document.body.innerHTML = `<div id="noteContainer"><div class="interaction-container"><div class="note-content">正文</div></div></div>`
    history.pushState({}, "", "/explore/6a9d6e5700000000250376f0")
    await new Promise((r) => setTimeout(r, 120))
    const noteHost = document.querySelector('[data-redclipper-bar="note"]')
    expect(noteHost).not.toBeNull()
    expect(noteHost?.parentElement).toBe(document.body)
    expect(noteHost?.shadowRoot?.querySelector(".rc-wrap.floating")).not.toBeNull()
    const shadowStyle = noteHost?.shadowRoot?.querySelector("style")?.textContent || ""
    expect(shadowStyle).toContain("top: 12px; right: 20px;")
    expect(shadowStyle).toContain("top: calc(100% + 6px); bottom: auto;")
    expect(shadowStyle).toContain("flex-wrap: nowrap;")
    expect(shadowStyle).toContain("border-radius: 12px;")
    expect(shadowStyle).not.toContain("border-radius: 999px;")

    // Note page hides scope selector when only 1 default scope is active
    expect((noteHost?.shadowRoot?.querySelector(".rc-scope-wrap") as HTMLElement | null)?.hidden).toBe(false)

    // Scope dropdown and copy dropdown close on blank clicks and toggle mutually
    const scopeBtn = noteHost?.shadowRoot?.querySelector("#rc-scope-btn") as HTMLButtonElement | null
    const scopeMenu = noteHost?.shadowRoot?.querySelector("#rc-scope-menu") as HTMLElement | null
    const menuBtn = noteHost?.shadowRoot?.querySelector("#rc-menu-btn") as HTMLButtonElement | null
    const copyMenu = noteHost?.shadowRoot?.querySelector("#rc-menu") as HTMLElement | null
    scopeBtn?.click()
    expect(scopeMenu?.classList.contains("open")).toBe(true)
    menuBtn?.click()
    expect(scopeMenu?.classList.contains("open")).toBe(false)
    expect(copyMenu?.classList.contains("open")).toBe(true)
    document.body.click()
    expect(copyMenu?.classList.contains("open")).toBe(false)
    menuBtn?.click()
    expect(copyMenu?.classList.contains("open")).toBe(true)
    menuBtn?.click()
    expect(copyMenu?.classList.contains("open")).toBe(false)
  })

  it("avoids unnecessary XHS API calls on inspect and note extraction", async () => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 406 }))
    vi.stubGlobal("fetch", fetchSpy)
    const win = window as unknown as Record<string, unknown>
    win.__redclipperHooked = true
    win.__redclipperNavHooked = true
    win.mnsv2 = () => "sig_test"

    // Note present in __INITIAL_STATE__ (even without image_list) -> 0 network calls
    win.__INITIAL_STATE__ = {
      note: {
        noteDetailMap: {
          "6a9d6e5700000000250376f0": {
            note: {
              note_id: "6a9d6e5700000000250376f0",
              type: "normal",
              title: "纯文字不发多余请求",
              desc: "正文",
              user: { user_id: "5e539a000000000001008331", nickname: "测试作者" }
            }
          }
        }
      }
    }
    history.pushState({}, "", "/explore/6a9d6e5700000000250376f0?xsec_token=t1")
    await import("../src/injected/main-bridge")

    const sendBridge = (action: string, payload: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const rid = `${action}-${Math.random()}`
        const handler = (event: MessageEvent) => {
          const d = event.data as Record<string, unknown> | null
          if (d && d.channel === "REDCLIPPER_BRIDGE_V1" && d.direction === "to-isolated" && d.requestId === rid) {
            window.removeEventListener("message", handler)
            resolve(d)
          }
        }
        window.addEventListener("message", handler)
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { channel: "REDCLIPPER_BRIDGE_V1", direction: "to-main", requestId: rid, action, payload },
            origin: window.location.origin,
            source: window
          })
        )
      })

    const noteRes = await sendBridge("EXTRACT_NOTE", {})
    expect(noteRes.ok).toBe(true)
    expect((noteRes.data as Record<string, unknown>).raw_note).toBeUndefined()
    expect(fetchSpy).toHaveBeenCalledTimes(0)

    // Missing state: INSPECT_CURRENT_PAGE makes 0 requests; EXTRACT_NOTE tries at most 1 fallback then DOM
    win.__INITIAL_STATE__ = {}
    document.body.innerHTML = `<div id="noteContainer"><div id="detail-title">DOM兜底标题</div></div>`
    const inspectRes = await sendBridge("INSPECT_CURRENT_PAGE", {})
    expect(inspectRes.ok).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(0)

    const domFallbackRes = await sendBridge("EXTRACT_NOTE", {})
    expect(domFallbackRes.ok).toBe(true)
    expect((domFallbackRes.data as Record<string, unknown>).title).toBe("DOM兜底标题")
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // 406 opens 60s circuit breaker: subsequent missing note does NOT fire another network call
    history.pushState({}, "", "/explore/6b9d6e5700000000250376f1?xsec_token=t2")
    const secondFallback = await sendBridge("EXTRACT_NOTE", {})
    expect(secondFallback.ok).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    vi.unstubAllGlobals()
  })

  it("hides scope switcher on single default scope and sanitizes recent dock URLs", async () => {
    history.pushState({}, "", "/explore")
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
                mode: "folder",
                availableScopes: ["默认分组"],
                notesCount: 2,
                creatorsCount: 1,
                recent: [
                  {
                    kind: "note",
                    id: "n1",
                    title: '恶意"标题<img src=x onerror=alert(1)>',
                    accountScope: "默认分组",
                    url: "javascript:alert(1)"
                  },
                  {
                    kind: "note",
                    id: "n2",
                    title: "正常笔记",
                    accountScope: "默认分组",
                    url: "https://www.xiaohongshu.com/explore/abc"
                  }
                ]
              }
            }
          }
          return { ok: true, data: { exists: false } }
        },
        onMessage: { addListener: () => {} }
      }
    }

    await import("../src/injected/main-bridge")
    await import("../src/content/index")
    await new Promise((r) => setTimeout(r, 80))

    const dockHost = document.querySelector('[data-redclipper-bar="dock"]')
    expect(dockHost?.shadowRoot?.querySelector("#rc-dock-sub")?.textContent).toContain("已连本地库")
    const recentBox = dockHost?.shadowRoot?.querySelector("#rc-dock-recent")
    expect(recentBox).not.toBeNull()
    expect(recentBox?.querySelector("img")).toBeNull()
    expect(recentBox?.querySelectorAll("span.rc-dock-item").length).toBe(1)
    expect(recentBox?.querySelector("span.rc-dock-item")?.textContent).toContain("恶意\"标题<img src=x onerror=alert(1)>")
    const safeLink = recentBox?.querySelector("a.rc-dock-item") as HTMLAnchorElement | null
    expect(safeLink?.getAttribute("href")).toBe("https://www.xiaohongshu.com/explore/abc")
    expect(safeLink?.getAttribute("rel")).toContain("noopener")

    document.body.innerHTML = `<div id="noteContainer"><div class="note-content">单分组</div></div>`
    history.pushState({}, "", "/explore/6a9d6e5700000000250376f2")
    await new Promise((r) => setTimeout(r, 120))
    const singleNoteHost = document.querySelector('[data-redclipper-bar="note"]')
    expect((singleNoteHost?.shadowRoot?.querySelector(".rc-scope-wrap") as HTMLElement | null)?.hidden).toBe(true)
  })

  it("keeps fresh browser-only UI lightweight with primary copy, quiet save, and zero lookup", async () => {
    history.pushState({}, "", "/explore")
    const sendSpy = vi.fn(async (msg: Record<string, unknown>) => {
      if (msg.type === "BRIDGE_STATUS") {
        return {
          ok: true,
          data: {
            connected: false,
            standalone: true,
            availableScopes: ["默认分组"],
            notesCount: 0,
            creatorsCount: 0,
            standaloneNotesCount: 0,
            standaloneCreatorsCount: 0,
            recent: []
          }
        }
      }
      return { ok: true, data: { exists: false } }
    })
    ;(globalThis as unknown as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: async () => ({}),
          set: async () => {}
        }
      },
      runtime: {
        sendMessage: sendSpy,
        onMessage: { addListener: () => {} }
      }
    }

    await import("../src/injected/main-bridge")
    await import("../src/content/index")
    await new Promise((r) => setTimeout(r, 80))

    const dockHost = document.querySelector('[data-redclipper-bar="dock"]')
    expect((dockHost?.shadowRoot?.querySelector("#rc-dock-sub") as HTMLElement | null)?.hidden).toBe(true)
    expect((dockHost?.shadowRoot?.querySelector("#rc-dock-recent") as HTMLElement | null)?.hidden).toBe(true)
    expect((dockHost?.shadowRoot?.querySelector("#rc-dock-refresh") as HTMLElement | null)?.hidden).toBe(true)
    expect(dockHost?.shadowRoot?.querySelector("#rc-dock-opt")?.textContent).toBe("设置")

    document.body.innerHTML = `<div id="noteContainer"><div class="note-content">轻量复制</div></div>`
    history.pushState({}, "", "/explore/6a9d6e5700000000250376f9")
    await new Promise((r) => setTimeout(r, 120))
    const noteHost = document.querySelector('[data-redclipper-bar="note"]')
    const saveBtn = noteHost?.shadowRoot?.querySelector("#rc-save-btn") as HTMLButtonElement | null
    expect(saveBtn?.hidden).toBe(false)
    expect(saveBtn?.classList.contains("rc-btn-primary")).toBe(false)
    expect(saveBtn?.textContent).toContain("暂存")
    expect((noteHost?.shadowRoot?.querySelector("#rc-lib-badge") as HTMLElement | null)?.hidden).toBe(true)
    expect((noteHost?.shadowRoot?.querySelector(".rc-scope-wrap") as HTMLElement | null)?.hidden).toBe(true)
    const copyBtn = noteHost?.shadowRoot?.querySelector("#rc-copy-btn") as HTMLButtonElement | null
    expect(copyBtn?.classList.contains("rc-btn-primary")).toBe(true)
    expect(copyBtn?.textContent).toContain("复制笔记")
    expect(sendSpy.mock.calls.some((call) => call[0].type === "LOOKUP_ITEM")).toBe(false)
  })
})
