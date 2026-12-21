export type AccountScopeChoice = "auto" | (string & {})
export type ResolvedAccountScope = string
export type UsageModePreference = "auto" | "copy" | "library"
export type EffectiveUsageMode = "copy" | "library"

export type CopyFormat = "default" | "json" | "csv" | "tsv"
export type ContentTopicMode = "keep" | "normalizeTopics" | "removeTopics"
export type TagListMode = "plain" | "withHash" | "text"
export type NumberFormatMode = "raw" | "wan" | "wanSuffix"
export type DurationFormatMode = "human" | "seconds" | "clock"

export interface XhsNoteRecord {
  note_id: string
  url: string
  type: "视频" | "图文"
  title: string
  content: string
  tag_list: string[]
  liked_count: number | null
  collected_count: number | null
  comment_count: number | null
  share_count: number | null
  create_time: number | null
  "user.user_id": string
  "user.url": string
  "user.nickname": string
  image_count: number | null
  note_cover: string
  image_urls: string
  duration: number | null
  video_play_url: string
  collected_at: number
  raw_note?: Record<string, unknown>
}

export interface XhsBloggerRecord {
  user_id: string
  url: string
  pgy_url: string
  nickname: string
  avatar: string
  red_id: string
  fans_count: number | null
  gender: "男" | "女" | ""
  desc: string
  interaction_count: number | null
  follows_count: number | null
  ip_location: string
  collected_at: number
  raw_blogger?: Record<string, unknown>
}

export interface ColumnDef<T> {
  key: keyof T & string
  name: string
  category: string
  defaultEnabled: boolean
  kind: "text" | "number" | "date" | "url" | "tags" | "duration" | "content" | "multiline_url"
  tooltip?: string
}

export interface CopyPreferences {
  format: CopyFormat
  skipHeader: boolean
  jsonUseRawValue: boolean
  contentTopicMode: ContentTopicMode
  tagListMode: TagListMode
  numberMode: NumberFormatMode
  durationMode: DurationFormatMode
  noteFields: string[]
  bloggerFields: string[]
}

export interface ExtensionPreferences {
  usageMode: UsageModePreference
  defaultScope: AccountScopeChoice
  autoFetchBloggerForNote: boolean
  copy: CopyPreferences
}

export interface BridgePreferences {
  autoFetchBloggerForNote?: boolean
  copy?: Partial<CopyPreferences>
}

export interface BridgeConfig {
  data_dir: string
  raw_dir: string
  save_raw: boolean
  default_scope: AccountScopeChoice
  install_dir: string
  github_repo: string
  available_scopes?: string[]
  preferences?: BridgePreferences
  mode?: "workbench" | "folder"
}

export interface NativeBridgeStatus {
  connected: boolean
  standalone?: boolean
  hostVersion?: string
  diskVersion?: string
  extensionId?: string
  config?: BridgeConfig
  availableScopes?: string[]
  browserInstallDir?: string
  mode?: "workbench" | "folder"
  notesCount?: number
  creatorsCount?: number
  standaloneNotesCount?: number
  standaloneCreatorsCount?: number
  dbPath?: string
  recent?: RecentClipItem[]
  error?: string
  installHint?: string
}

export interface LookupItemResult {
  exists: boolean
  id: string
  accountScope?: string
  starred?: boolean
  isAdSample?: boolean
  brandName?: string
  updatedAt?: string
}

export interface UpdateInfo {
  version: string
  downloadUrl: string
  sha256Url?: string
  releaseUrl: string
  notes?: string
}

export interface RecentClipItem {
  kind: "note" | "creator"
  id: string
  title: string
  subtitle: string
  url: string
  accountScope: string
  savedAt: string
}

export interface PageContextSummary {
  kind: "note" | "creator" | "unsupported"
  id: string
  url: string
  title: string
  subtitle: string
  ready: boolean
  error?: string
}
