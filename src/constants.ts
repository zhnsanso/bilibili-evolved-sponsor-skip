export const DEFAULT_SERVERS = ['https://bsb.prts.cc', 'https://bsb.mugendaimewtype.com']

/** 多行默认值, 直接作为设置项的初始文本 */
export const DEFAULT_SERVERS_TEXT = DEFAULT_SERVERS.join('\n')

/** 旧版单服务器设置的回退值 */
export const DEFAULT_SERVER = DEFAULT_SERVERS[0]

export const DEFAULT_ENABLED_CATEGORIES = ['sponsor', 'selfpromo', 'intro', 'outro']

/** 类别设置界面中的顺序; 仅包含本组件实际处理的类别 */
export const CATEGORY_ORDER = [
  'sponsor',
  'selfpromo',
  'interaction',
  'intro',
  'outro',
  'preview',
  'filler',
  'music_offtopic',
  'padding',
  'jumpscare',
]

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
  padding: '补时长内容',
  jumpscare: '惊吓镜头',
  poi_highlight: '亮点',
  chapter: '章节',
  exclusive_access: '独占内容',
  aigc: 'AI 生成内容',
}

export const MODE_LABELS: Record<string, string> = {
  off: '关闭',
  overlay: '仅提示',
  manual: '手动',
  auto: '自动',
}

export const NOTICE_STYLE_LABELS: Record<string, string> = {
  full: '完整',
  mini: '迷你',
  faded: '淡化',
}

/** 成功响应的缓存时长 (6 小时) */
export const CACHE_SUCCESS_TTL = 6 * 60 * 60 * 1000
/** 空结果的缓存时长 (10 分钟) */
export const CACHE_EMPTY_TTL = 10 * 60 * 1000
/** 内存缓存最多保留的前缀数量 */
export const CACHE_LIMIT = 100
/** 单次 API 请求超时 (6 秒) */
export const REQUEST_TIMEOUT = 6000
/** 跳过提示出现后允许撤销的时间窗口 */
export const UNDO_WINDOW = 8000
/** 跳过提示的默认展示时长 */
export const NOTICE_DURATION = 5000
/** 播放器初始化时可能把进度重置回 0, 8 秒内允许重新应用 UP 主片头跳过 */
export const UPLOADER_GUARD_WINDOW = 8000
/** 只在视频开头这段时间内应用 UP 主片头规则 */
export const UPLOADER_START_WINDOW = 8
/** 「立即跳过」快捷键最多向前查找的秒数 */
export const SKIP_NOW_WINDOW = 10
/** UP 主片头规则允许配置的最大秒数 */
export const MAX_UPLOADER_INTRO = 300

/**
 * 服务器连续失败后的冷却阶梯.
 *
 * 记录保存在 localStorage 中, 避免每次切视频都重新等待同一个故障节点;
 * 设置界面提供清除入口. 第一个阶梯较短, 防止一次网络抖动导致长时间不可用.
 */
export const SERVER_BACKOFF_STEPS = [
  30 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
]

export const SERVER_HEALTH_STORAGE_KEY = 'sponsorSkip.serverHealth.v1'
