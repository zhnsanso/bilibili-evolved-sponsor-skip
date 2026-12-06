import { DEFAULT_ENABLED_CATEGORIES, DEFAULT_SERVER } from './constants'

/** 校验并规范化服务器地址; 非法地址回退到默认服务器 */
export const normalizeServer = (raw: unknown): string => {
  if (typeof raw !== 'string') {
    return DEFAULT_SERVER
  }
  const value = raw.trim().replace(/\/+$/, '')
  if (!value) {
    return DEFAULT_SERVER
  }
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return DEFAULT_SERVER
    }
    return value
  } catch {
    return DEFAULT_SERVER
  }
}

/** 解析逗号分隔的类别列表; 空列表回退到默认类别 */
export const parseCategories = (raw: unknown): Set<string> => {
  if (typeof raw !== 'string') {
    return new Set(DEFAULT_ENABLED_CATEGORIES)
  }
  const categories = raw
    .split(',')
    .map(category => category.trim())
    .filter(category => category.length > 0)
  return new Set(categories.length > 0 ? categories : DEFAULT_ENABLED_CATEGORIES)
}

/** 将秒数格式化为 m:ss 或 h:mm:ss */
export const formatTime = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`
}
