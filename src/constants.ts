export const DEFAULT_SERVER = 'https://bsb.prts.cc'

export const DEFAULT_ENABLED_CATEGORIES = ['sponsor', 'selfpromo', 'intro', 'outro']

/** 仅使用本地映射, 不把服务端文本直接插入页面 */
export const CATEGORY_LABELS: Record<string, string> = {
  sponsor: '赞助',
  selfpromo: '自我推广',
  interaction: '互动提醒',
  intro: '片头',
  outro: '片尾',
  preview: '预览',
  filler: '填充',
  music_offtopic: '非音乐部分',
  poi_highlight: '亮点',
  chapter: '章节',
}

/** 成功响应的缓存时长 (6 小时) */
export const CACHE_SUCCESS_TTL = 6 * 60 * 60 * 1000
/** 空结果的缓存时长 (10 分钟) */
export const CACHE_EMPTY_TTL = 10 * 60 * 1000
/** 内存缓存最多保留的前缀数量 */
export const CACHE_LIMIT = 100
/** 单次 API 请求超时 (6 秒) */
export const REQUEST_TIMEOUT = 6000
/** 请求失败后的冷却时间, 避免连续切换视频时重复请求故障服务器 */
export const FAILURE_COOLDOWN = 30 * 1000
/** 跳过提示出现后允许撤销的时间窗口 */
export const UNDO_WINDOW = 8000
/** 跳过提示的展示时长 */
export const NOTICE_DURATION = 5000
