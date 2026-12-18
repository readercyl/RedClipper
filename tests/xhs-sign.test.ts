// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { buildSignedXhsHeaders, encodeXhsBase64, md5Hex } from "../src/injected/xhs-sign"

describe("xhs-sign", () => {
  it("computes standard RFC1321 MD5 digests and XHS base64", () => {
    expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e")
    expect(md5Hex("hello")).toBe("5d41402abc4b2a76b9719d911017c592")
    expect(encodeXhsBase64("hello")).toMatch(/^[A-Za-z0-9+/=]+$/)
  })

  it("signs XHS web API headers using window.mnsv2 and falls back to _webmsxyw", () => {
    const mockMnsv2 = (fullInput: string, fullMd5: string, pathMd5: string) => {
      expect(fullInput).toContain("/api/sns/web/v1/user/otherinfo")
      expect(fullMd5).toBe(md5Hex(fullInput))
      expect(pathMd5).toBe(md5Hex("/api/sns/web/v1/user/otherinfo?target_user_id=123"))
      return "signed_token_x3"
    }
    const headers = buildSignedXhsHeaders("/api/sns/web/v1/user/otherinfo?target_user_id=123", undefined, {
      mnsv2: mockMnsv2,
      xsecplatform: "PC"
    })
    expect(headers).not.toBeNull()
    expect(headers?.["x-s"]).toMatch(/^XYS_/)
    expect(headers?.["x-b3-traceid"]).toHaveLength(16)
    expect(headers?.["x-xray-traceid"]).toHaveLength(32)
    expect(headers?.["x-s-common"]).toBeTruthy()

    const legacy = buildSignedXhsHeaders("/api/sns/web/v1/feed", { source_note_id: "abc" }, {
      _webmsxyw: () => ({ "X-s": "LEGACY_XS", "X-t": "1700000000000" })
    })
    expect(legacy?.["x-s"]).toBe("LEGACY_XS")
    expect(legacy?.["x-t"]).toBe("1700000000000")
  })
})
