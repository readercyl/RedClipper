import { describe, expect, it } from "vitest"
import { mergePreferences, resolveEffectiveUsageMode } from "../src/shared/prefs"

describe("usageMode preference and effective mode resolution", () => {
  it("defaults fresh browser-only users to lightweight copy-only mode", () => {
    const prefs = mergePreferences({})
    expect(prefs.usageMode).toBe("auto")
    expect(resolveEffectiveUsageMode(prefs.usageMode, { connected: false, standaloneTotal: 0 })).toBe("copy")
  })

  it("auto-enables library mode when native bridge is connected or local items exist", () => {
    expect(resolveEffectiveUsageMode("auto", { connected: true, standaloneTotal: 0 })).toBe("library")
    expect(resolveEffectiveUsageMode("auto", { connected: false, standaloneTotal: 3 })).toBe("library")
  })

  it("honors explicit copy or library override", () => {
    expect(resolveEffectiveUsageMode("copy", { connected: true, standaloneTotal: 50 })).toBe("copy")
    expect(resolveEffectiveUsageMode("library", { connected: false, standaloneTotal: 0 })).toBe("library")
    expect(mergePreferences({ usageMode: "copy" }).usageMode).toBe("copy")
    expect(mergePreferences({ usageMode: "library" }).usageMode).toBe("library")
    expect(mergePreferences({ usageMode: "invalid" }).usageMode).toBe("auto")
  })
})
