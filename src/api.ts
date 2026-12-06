import { monkey } from '@/core/ajax'
import {
  CACHE_EMPTY_TTL,
  CACHE_LIMIT,
  CACHE_SUCCESS_TTL,
  FAILURE_COOLDOWN,
  REQUEST_TIMEOUT,
} from './constants'
import type { SponsorActionType, SponsorSegment, SponsorSegmentGroup } from './types'

interface CacheEntry {
  expiresAt: number
  groups: SponsorSegmentGroup[]
}

const groupsCache = new Map<string, CacheEntry>()
const pendingRequests = new Map<string, Promise<SponsorSegmentGroup[]>>()
const failureUntil = new Map<string, number>()
const prefixCache = new Map<string, string>()

const delay = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms))

/**
 * `monkey` 没有处理 `ontimeout`, 超时后 Promise 可能永远挂起.
 * 用外部计时器兜底, 保证重试和请求合并能正常结束.
 */
const withTimeout = <T>(promise: Promise<T>, timeout: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`请求超时 (${timeout}ms)`))
    }, timeout)
    promise.then(
      value => {
        window.clearTimeout(timer)
        resolve(value)
      },
      error => {
        window.clearTimeout(timer)
        reject(error)
      },
    )
  })

const sha256Hex = async (value: string): Promise<string> => {
  const subtle = window.crypto?.subtle
  if (!subtle) {
    throw new Error('当前环境不支持 Web Crypto, 无法计算 BVID 前缀')
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** 计算用于请求的 SHA-256 前 4 位; 缓存避免重复计算 */
export const getBvidPrefix = async (bvid: string): Promise<string> => {
  const cached = prefixCache.get(bvid)
  if (cached) {
    return cached
  }
  const prefix = (await sha256Hex(bvid)).slice(0, 4)
  if (prefixCache.size >= 500) {
    prefixCache.clear()
  }
  prefixCache.set(bvid, prefix)
  return prefix
}

const isSegmentGroup = (value: unknown): value is SponsorSegmentGroup => {
  if (!value || typeof value !== 'object') {
    return false
  }
  const group = value as { videoID?: unknown; segments?: unknown }
  return typeof group.videoID === 'string' && Array.isArray(group.segments)
}

const parseActionType = (value: unknown): SponsorActionType | null => {
  // SponsorBlock 协议历史上允许省略 actionType, 默认按 skip 处理.
  if (value === undefined || value === null) {
    return 'skip'
  }
  switch (value) {
    case 'skip':
    case 'mute':
    case 'full':
    case 'poi':
      return value
    default:
      return null
  }
}

const parseSegment = (value: unknown, bvid: string): SponsorSegment | null => {
  if (!value || typeof value !== 'object') {
    return null
  }
  const raw = value as {
    UUID?: unknown
    segment?: unknown
    category?: unknown
    actionType?: unknown
    cid?: unknown
  }
  const range = raw.segment
  if (!Array.isArray(range) || range.length < 2) {
    return null
  }
  const [start, end] = range
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start
  ) {
    return null
  }
  if (typeof raw.category !== 'string' || raw.category.length === 0) {
    return null
  }
  const actionType = parseActionType(raw.actionType)
  if (!actionType) {
    return null
  }
  const uuid =
    typeof raw.UUID === 'string' && raw.UUID.length > 0
      ? raw.UUID
      : `${bvid}:${start}:${end}:${raw.category}`
  let cid: string | undefined
  if (typeof raw.cid === 'string' && raw.cid.length > 0) {
    cid = raw.cid
  } else if (typeof raw.cid === 'number' && Number.isFinite(raw.cid)) {
    cid = String(raw.cid)
  }
  return {
    uuid,
    start,
    end,
    category: raw.category,
    actionType,
    cid,
  }
}

const parseResponse = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value
  }
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

const requestOnce = async (url: string): Promise<SponsorSegmentGroup[]> => {
  const response = await withTimeout(
    monkey<unknown>({
      method: 'GET',
      url,
      timeout: REQUEST_TIMEOUT,
      responseType: 'json',
    }),
    REQUEST_TIMEOUT + 1000,
  )
  const data = parseResponse(response)
  if (!Array.isArray(data)) {
    return []
  }
  return data.filter(isSegmentGroup)
}

const requestWithRetry = async (url: string): Promise<SponsorSegmentGroup[]> => {
  try {
    return await requestOnce(url)
  } catch {
    await delay(800)
    return requestOnce(url)
  }
}

const trimMap = <T>(map: Map<string, T>) => {
  while (map.size > CACHE_LIMIT) {
    const oldest = map.keys().next().value
    if (oldest === undefined) {
      return
    }
    map.delete(oldest)
  }
}

const loadGroups = (server: string, prefix: string): Promise<SponsorSegmentGroup[]> => {
  const key = `${server}|${prefix}`
  const cached = groupsCache.get(key)
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return Promise.resolve(cached.groups)
    }
    groupsCache.delete(key)
  }

  const cooldown = failureUntil.get(key)
  if (cooldown !== undefined) {
    if (cooldown > Date.now()) {
      return Promise.reject(new Error('服务器请求处于失败冷却期'))
    }
    failureUntil.delete(key)
  }

  const pending = pendingRequests.get(key)
  if (pending) {
    return pending
  }

  const request = requestWithRetry(`${server}/api/skipSegments/${prefix}`)
    .then(groups => {
      failureUntil.delete(key)
      groupsCache.delete(key)
      groupsCache.set(key, {
        groups,
        expiresAt: Date.now() + (groups.length > 0 ? CACHE_SUCCESS_TTL : CACHE_EMPTY_TTL),
      })
      trimMap(groupsCache)
      return groups
    })
    .catch((error: unknown) => {
      failureUntil.set(key, Date.now() + FAILURE_COOLDOWN)
      trimMap(failureUntil)
      throw error
    })
    .finally(() => {
      pendingRequests.delete(key)
    })

  pendingRequests.set(key, request)
  return request
}

/**
 * 获取某个 BVID 可执行的 `skip` / `mute` 片段.
 *
 * 只向服务器发送 BVID 的 SHA-256 前 4 位, 并在本地按完整 BVID 过滤.
 * `full` / `poi` 不包含时间范围或不需要自动处理, 直接忽略.
 */
export const fetchSegmentsForBvid = async (
  bvid: string,
  server: string,
  cid?: string,
): Promise<SponsorSegment[]> => {
  const prefix = await getBvidPrefix(bvid)
  const groups = await loadGroups(server, prefix)
  const group = groups.find(item => item.videoID === bvid)
  if (!group) {
    return []
  }

  const expectedCid = typeof cid === 'string' && cid.length > 0 ? cid : null
  const segments: SponsorSegment[] = []
  for (const raw of group.segments) {
    const segment = parseSegment(raw, bvid)
    if (!segment || (segment.actionType !== 'skip' && segment.actionType !== 'mute')) {
      continue
    }
    // 服务端按 cid 区分分 P; 旧数据没有 cid 时保留, 避免整段失效.
    if (expectedCid && segment.cid && segment.cid !== expectedCid) {
      continue
    }
    segments.push(segment)
  }
  return segments.sort((a, b) => a.start - b.start)
}
