export type AccountScopeChoice = "auto" | "青城 AI" | "青城 AIGC" | (string & {})
export type ResolvedAccountScope = "青城 AI" | "青城 AIGC" | (string & {})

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
  create_date: string
  create_time: number | null
  update_time: number | null
  ip_location: string
  "user.user_id": string
  "user.url": string
  "user.nickname": string
  "user.red_id": string
  "user.fans_count": number | null
  "user.interaction_count": number | null
  "user.desc": string
  image_count: number | null
  note_cover: string
  image_urls: string
  duration: number | null
  video_play_url: string
  search_keywords: string[]
  collected_at: number
  video_transcript: string
  video_subtitle_url?: string
  raw_note?: Record<string, unknown>
  raw_blogger?: Record<string, unknown>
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
  profession_tag: string
  location_tag: string
  birthday_tag: string
  college_tag: string
  note_count: number | null
  search_keywords: string[]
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
  hostVersion?: string
  diskVersion?: string
  extensionId?: string
  config?: BridgeConfig
  availableScopes?: string[]
  browserInstallDir?: string
  mode?: "workbench" | "folder"
  notesCount?: number
  creatorsCount?: number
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
