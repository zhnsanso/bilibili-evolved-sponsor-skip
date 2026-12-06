const BVID_PATTERN = /^BV1[0-9A-Za-z]{9}$/
const BVID_IN_PATH = /\/video\/(BV1[0-9A-Za-z]{9})(?:[/?#]|$)/

export const isBvid = (value: unknown): value is string =>
  typeof value === 'string' && BVID_PATTERN.test(value)

/**
 * 从当前页面解析 BVID.
 *
 * 优先使用 URL, 其次读取页面初始状态. 不发起额外请求.
 */
export const getCurrentBvid = (rawUrl: string = location.href): string | null => {
  const pathMatch = rawUrl.match(BVID_IN_PATH)
  if (pathMatch) {
    return pathMatch[1]
  }

  try {
    const url = new URL(rawUrl, location.origin)
    const fromQuery = url.searchParams.get('bvid')
    if (isBvid(fromQuery)) {
      return fromQuery
    }
  } catch {
    // 忽略非法 URL, 继续尝试页面状态
  }

  const win = (typeof unsafeWindow === 'undefined' ? window : unsafeWindow) as any
  const initialStateKey = '__INITIAL_STATE__'
  const state = win[initialStateKey]
  const candidates = [state?.bvid, state?.videoData?.bvid, win.bvid]
  for (const candidate of candidates) {
    if (isBvid(candidate)) {
      return candidate
    }
  }

  return null
}
