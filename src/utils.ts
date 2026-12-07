import {
  DEFAULT_ENABLED_CATEGORIES,
  DEFAULT_SERVER,
  DEFAULT_SERVERS,
  DEFAULT_SERVERS_TEXT,
  MAX_UPLOADER_INTRO,
} from './constants'
import type { CategoryMode, SponsorSegment, UploaderIntroRule } from './types'

/** 校验单个服务器地址; 非法地址返回 null */
export const toServerUrl = (raw: unknown): string | null => {
  if (typeof raw !== 'string') {
    return null
  }
  const value = raw.trim().replace(/\/+$/, '')
  if (!value) {
    return null
  }
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null
    }
    return value
  } catch {
    return null
  }
}

/** 校验并规范化服务器地址; 非法地址回退到默认服务器 */
export const normalizeServer = (raw: unknown): string => toServerUrl(raw) ?? DEFAULT_SERVER

/**
 * 解析服务器列表.
 *
 * `servers` 为空时使用默认主/备服务器; 旧版自定义 `server` 仍然生效,
 * 但只有在列表保持默认值时才接管, 避免升级后把请求发给意料之外的节点.
 */
export const parseServers = (raw: unknown, legacyServer?: unknown): string[] => {
  const servers: string[] = []
  const add = (value: string) => {
    const url = toServerUrl(value)
    if (url && !servers.includes(url)) {
      servers.push(url)
    }
  }
  if (typeof raw === 'string') {
    raw.split(/[\n,]+/).forEach(add)
  }
  const legacy = toServerUrl(legacyServer)
  const rawText = typeof raw === 'string' ? raw.trim() : ''
  if (legacy && legacy !== DEFAULT_SERVER && (rawText === '' || rawText === DEFAULT_SERVERS_TEXT)) {
    return [legacy]
  }
  if (servers.length === 0) {
    DEFAULT_SERVERS.forEach(add)
  }
  return servers
}

const splitCategories = (raw: unknown): string[] => {
  if (typeof raw !== 'string') {
    return []
  }
  return raw
    .split(',')
    .map(category => category.trim())
    .filter(category => category.length > 0)
}

const isCategoryMode = (value: unknown): value is CategoryMode =>
  value === 'off' || value === 'overlay' || value === 'manual' || value === 'auto'

const parseModeOverrides = (raw: unknown): Map<string, CategoryMode> => {
  const overrides = new Map<string, CategoryMode>()
  if (typeof raw !== 'string') {
    return overrides
  }
  for (const entry of raw.split(/[,\n;]+/)) {
    const [name, mode] = entry.split(/[:=]/).map(part => part.trim())
    if (name && isCategoryMode(mode)) {
      overrides.set(name, mode)
    }
  }
  return overrides
}

/**
 * 把旧的 `enabledCategories` 与新的 `categoryModes` 合并成类别 → 模式映射.
 *
 * 旧设置中的启用类别按 `auto` 处理; `categoryModes` 中的显式值覆盖它,
 * 因此升级后行为不变, 也允许把所有类别都设为 `off`.
 */
export const parseCategoryModes = (
  enabledRaw: unknown,
  modesRaw: unknown,
): Map<string, CategoryMode> => {
  const modes = new Map<string, CategoryMode>()
  const enabled = splitCategories(enabledRaw)
  const overrides = parseModeOverrides(modesRaw)
  if (enabled.length === 0 && overrides.size === 0) {
    DEFAULT_ENABLED_CATEGORIES.forEach(category => modes.set(category, 'auto'))
  } else {
    enabled.forEach(category => modes.set(category, 'auto'))
  }
  for (const [category, mode] of overrides) {
    modes.set(category, mode)
  }
  return modes
}

/** 解析 `mid=秒数` 形式的 UP 主片头规则; 同一 mid 保留较大值 */
export const parseUploaderRules = (raw: unknown): UploaderIntroRule[] => {
  if (typeof raw !== 'string') {
    return []
  }
  const rules = new Map<string, number>()
  for (const line of raw.split(/[\n,;]+/)) {
    const match = line.trim().match(/^([1-9]\d*)\s*[:=]\s*(\d+(?:\.\d+)?)$/)
    if (!match) {
      continue
    }
    const seconds = Math.min(MAX_UPLOADER_INTRO, Math.floor(Number(match[2])))
    if (!(seconds > 0)) {
      continue
    }
    rules.set(match[1], Math.max(rules.get(match[1]) ?? 0, seconds))
  }
  return Array.from(rules, ([mid, seconds]) => ({ mid, seconds }))
}

/** 把设置里的数值限制为非负数 */
export const toNonNegativeNumber = (value: unknown, fallback = 0): number => {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/**
 * 过滤过短片段.
 *
 * 先把同一动作下相邻/重叠的片段连成一组, 再用整组跨度判断,
 * 避免两个各自很短但连在一起的片段被误删. 保留原始 UUID 以便撤销.
 */
export const filterShortSegments = (
  segments: SponsorSegment[],
  minSkip: number,
  minMute: number,
): SponsorSegment[] => {
  const sorted = segments.slice().sort((a, b) => a.start - b.start)
  if (minSkip <= 0 && minMute <= 0) {
    return sorted
  }
  const result: SponsorSegment[] = []
  const thresholds: [string, number][] = [
    ['skip', minSkip],
    ['mute', minMute],
  ]
  for (const [action, threshold] of thresholds) {
    const list = sorted.filter(segment => segment.actionType === action)
    if (threshold <= 0) {
      result.push(...list)
      continue
    }
    let group: SponsorSegment[] = []
    let groupEnd = -1
    const flush = () => {
      if (group.length === 0) {
        return
      }
      if (groupEnd - group[0].start >= threshold) {
        result.push(...group)
      }
      group = []
      groupEnd = -1
    }
    for (const segment of list) {
      if (group.length === 0) {
        group = [segment]
        groupEnd = segment.end
        continue
      }
      if (segment.start <= groupEnd + 0.05) {
        group.push(segment)
        groupEnd = Math.max(groupEnd, segment.end)
        continue
      }
      flush()
      group = [segment]
      groupEnd = segment.end
    }
    flush()
  }
  return result.sort((a, b) => a.start - b.start)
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
