import type {
  AccountScopeChoice,
  BridgeConfig,
  CopyFormat,
  NativeBridgeStatus,
  PageContextSummary,
  RecentClipItem,
  UpdateInfo,
  XhsBloggerRecord,
  XhsNoteRecord
} from "./types"

export type BackgroundRequest =
  | { type: "BRIDGE_STATUS"; includeBrowserDirs?: boolean }
  | { type: "BRIDGE_GET_CONFIG" }
  | { type: "BRIDGE_SET_CONFIG"; patch: Partial<BridgeConfig> }
  | {
      type: "SAVE_NOTE"
      record: XhsNoteRecord
      accountScope: AccountScopeChoice
      isAdSample?: boolean
      brandName?: string
    }
  | {
      type: "SAVE_CREATOR"
      record: XhsBloggerRecord
      accountScope: AccountScopeChoice
    }
  | { type: "CHECK_UPDATE"; currentVersion: string }
  | { type: "APPLY_UPDATE"; update: UpdateInfo }
  | { type: "LOOKUP_ITEM"; kind: "note" | "creator"; id: string; url?: string }
  | { type: "RELOAD_EXTENSION" }
  | { type: "GET_RECENT_CLIPS" }
  | { type: "OPEN_OPTIONS" }
  | { type: "SET_STANDALONE_SCOPES"; scopes: string[] }
  | { type: "EXPORT_STANDALONE" }
  | { type: "CLEAR_STANDALONE" }
  | { type: "SYNC_STANDALONE_TO_BRIDGE" }

export type ContentRequest =
  | { type: "GET_PAGE_SUMMARY" }
  | {
      type: "COLLECT_AND_SAVE"
      accountScope?: AccountScopeChoice
      isAdSample?: boolean
      brandName?: string
    }
  | {
      type: "COLLECT_AND_COPY"
      format?: CopyFormat
      fieldKey?: string
    }

export type BridgeResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; installHint?: string }

export interface SaveClipResult {
  kind: "note" | "creator"
  id: string
  action: "added" | "updated"
  accountScope: string
  dataDir: string
  rawPath?: string
  storage?: "bridge" | "browser"
  recent: RecentClipItem[]
}

export interface ApplyUpdateResult {
  version: string
  installDir: string
  reloading: boolean
}

export type SummaryResponse =
  | { ok: true; summary: PageContextSummary }
  | { ok: false; error: string }

export type StatusResponse =
  | { ok: true; status: NativeBridgeStatus; update?: UpdateInfo }
  | { ok: false; error: string }
