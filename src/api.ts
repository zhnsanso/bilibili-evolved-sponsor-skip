import { monkey } from '@/core/ajax'
import { CACHE_EMPTY_TTL, CACHE_LIMIT, CACHE_SUCCESS_TTL, REQUEST_TIMEOUT } from './constants'
import { getServerCooldown, noteServerFailure, noteServerSuccess } from './server-health'
import type { SponsorActionType, SponsorSegment, SponsorSegmentGroup } from './types'

interface CacheEntry {
  expiresAt: number
  groups: SponsorSegmentGroup[]
}

interface HttpResponse {
  status: number
  data: unknown
}

interface RequestHandle {
  abort?: () => void
}

type GmRequest = (details: Record<string, unknown>) => RequestHandle

const groupsCache = new Map<string, CacheEntry>()
const pendingRequests = new Map<string, Promise<SponsorSegmentGroup[]>>()
const prefixCache = new Map<string, string>()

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
    source: 'community',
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

const getGmRequest = (): GmRequest | null => {
  if (typeof window === 'undefined') {
    return null
  }
  const request = (window as any).GM_xmlhttpRequest
  return typeof request === 'function' ? (request as GmRequest) : null
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>

const getFetch = (): FetchLike | null => {
  if (typeof window === 'undefined') {
    return null
  }
  const fetchFn = (window as any).fetch
  return typeof fetchFn === 'function' ? (fetchFn as FetchLike) : null
}

/**
 * 使用页面 fetch 读取完整响应.
 *
 * 两个服务器都返回 `Access-Control-Allow-Origin: *`, 因此可以直接拿到
 * 状态码, 从而区分 404 和 5xx. 页面 CSP 或网络导致 fetch 失败时,
 * 调用方会继续尝试 GM_xmlhttpRequest 和 monkey.
 */
const requestWithFetch = async (fetchFn: FetchLike, url: string): Promise<HttpResponse> => {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT)
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    })
    const text = await response.text()
    return { status: response.status, data: parseResponse(text) }
  } finally {
    window.clearTimeout(timer)
  }
}

const requestWithMonkey = async (url: string): Promise<HttpResponse> => {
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
  // `monkey` 不暴露状态码. 数组视为成功, 其余按「没有片段」处理.
  return { status: Array.isArray(data) ? 200 : 404, data }
}

/**
 * 读取完整响应, 以便区分 404 和 5xx.
 *
 * 优先使用页面 fetch (CORS 允许), 其次 `GM_xmlhttpRequest`, 最后退回
 * 只能拿到响应体的 `monkey`. 前两者失败通常是 CSP 或网络限制, 换一种
 * 方式仍可能成功.
 */
const requestWithStatus = async (url: string): Promise<HttpResponse> => {
  const fetchFn = getFetch()
  if (fetchFn) {
    try {
      return await requestWithFetch(fetchFn, url)
    } catch (error) {
      if ((error as { name?: unknown })?.name === 'AbortError') {
        throw error
      }
      // 页面 CSP 或跨域限制导致 fetch 失败时, 继续尝试油猴请求.
    }
  }

  const gmRequest = getGmRequest()
  if (!gmRequest) {
    return requestWithMonkey(url)
  }
  return new Promise<HttpResponse>((resolve, reject) => {
    let settled = false
    let handle: RequestHandle | null = null
    let timer = 0
    const finish = (callback: () => void) => {
      if (settled) {
        return
      }
      settled = true
      window.clearTimeout(timer)
      callback()
    }
    timer = window.setTimeout(() => {
      try {
        handle?.abort?.()
      } catch {
        // 忽略 abort 失败
      }
      finish(() => reject(new Error(`请求超时 (${REQUEST_TIMEOUT}ms)`)))
    }, REQUEST_TIMEOUT + 1000)
    try {
      handle = gmRequest({
        method: 'GET',
        url,
        timeout: REQUEST_TIMEOUT,
        responseType: 'json',
        nocache: true,
        onload: (response: any) =>
          finish(() =>
            resolve({
              status:
                typeof response?.status === 'number' && response.status >= 0
                  ? response.status
                  : 200,
              data: parseResponse(response?.response),
            }),
          ),
        onerror: () => finish(() => reject(new Error('网络错误'))),
        ontimeout: () => finish(() => reject(new Error('请求超时'))),
        onabort: () => finish(() => reject(new Error('请求已中止'))),
      })
    } catch (error) {
      finish(() => reject(error))
    }
  })
}

interface ServerResult {
  groups?: SponsorSegmentGroup[]
  error?: string
}

const requestServer = async (server: string, prefix: string): Promise<ServerResult> => {
  const url = `${server}/api/skipSegments/${prefix}`
  try {
    const response = await requestWithStatus(url)
    if (response.status === 404) {
      return { groups: [] }
    }
    if (response.status >= 200 && response.status < 300) {
      const data = parseResponse(response.data)
      if (Array.isArray(data)) {
        return { groups: data.filter(isSegmentGroup) }
      }
      return { error: `HTTP ${response.status} 响应格式无效` }
    }
    return { error: `HTTP ${response.status}` }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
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

const loadGroups = async (servers: string[], prefix: string): Promise<SponsorSegmentGroup[]> => {
  const key = `${servers.join('|')}|${prefix}`
  const cached = groupsCache.get(key)
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.groups
    }
    groupsCache.delete(key)
  }

  const pending = pendingRequests.get(key)
  if (pending) {
    return pending
  }

  const request = (async () => {
    const available = servers.filter(server => getServerCooldown(server) <= Date.now())
    if (available.length === 0) {
      throw new Error('所有服务器均处于失败冷却期')
    }
    const failures: string[] = []
    for (const server of available) {
      const result = await requestServer(server, prefix)
      if (result.groups) {
        noteServerSuccess(server)
        const { groups } = result
        groupsCache.delete(key)
        groupsCache.set(key, {
          groups,
          expiresAt: Date.now() + (groups.length > 0 ? CACHE_SUCCESS_TTL : CACHE_EMPTY_TTL),
        })
        trimMap(groupsCache)
        return groups
      }
      noteServerFailure(server)
      failures.push(`${server}: ${result.error ?? '未知错误'}`)
    }
    throw new Error(`片段请求失败: ${failures.join('; ')}`)
  })()

  pendingRequests.set(key, request)
  try {
    return await request
  } finally {
    pendingRequests.delete(key)
  }
}

/**
 * 获取某个 BVID 可执行的 `skip` / `mute` 片段.
 *
 * 只向服务器发送 BVID 的 SHA-256 前 4 位, 并在本地按完整 BVID 过滤.
 * 按服务器列表顺序尝试; 404 表示没有片段, 不再询问后面的镜像.
 */
export const fetchSegmentsForBvid = async (
  bvid: string,
  servers: string[],
  cid?: string,
): Promise<SponsorSegment[]> => {
  if (servers.length === 0) {
    return []
  }
  const prefix = await getBvidPrefix(bvid)
  const groups = await loadGroups(servers, prefix)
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
