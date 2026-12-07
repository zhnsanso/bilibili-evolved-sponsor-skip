const BVID_PATTERN = /^BV1[0-9A-Za-z]{9}$/
const BVID_IN_PATH = /\/video\/(BV1[0-9A-Za-z]{9})(?:[/?#]|$)/
const AVID_IN_PATH = /\/video\/av(\d+)/i

const XOR_CODE = 23442827791579n
// eslint-disable-next-line no-bitwise
const MAX_AVID = 1n << 51n
const BASE = 58n
const ALPHABET = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf'

export const isBvid = (value: unknown): value is string =>
  typeof value === 'string' && BVID_PATTERN.test(value)

const normalizeAid = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim().replace(/^av/i, '')
  if (!/^\d+$/.test(text)) {
    return null
  }
  const aid = Number(text)
  return Number.isSafeInteger(aid) && aid > 0 ? aid : null
}

/** 将 aid 编码为 BVID; 非法或超出范围时返回 null */
export const aidToBvid = (value: unknown): string | null => {
  const aid = normalizeAid(value)
  if (aid === null) {
    return null
  }
  const chars = ['B', 'V', '1', '0', '0', '0', '0', '0', '0', '0', '0', '0']
  // eslint-disable-next-line no-bitwise
  let tmp = (MAX_AVID | BigInt(aid)) ^ XOR_CODE
  let index = chars.length - 1
  while (tmp > 0n && index >= 0) {
    chars[index] = ALPHABET[Number(tmp % BASE)]
    tmp /= BASE
    index -= 1
  }
  ;[chars[3], chars[9]] = [chars[9], chars[3]]
  ;[chars[4], chars[7]] = [chars[7], chars[4]]
  const bvid = chars.join('')
  return isBvid(bvid) ? bvid : null
}

/** 把服务端或播放器给出的 cid 统一成非空字符串 */
export const toCid = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim()
  return /^\d+$/.test(text) && text !== '0' ? text : null
}

const readInitialState = (): any => {
  const win = (typeof unsafeWindow === 'undefined' ? window : unsafeWindow) as any
  const key = '__INITIAL_STATE__'
  return win?.[key]
}

/**
 * 从当前页面解析 BVID, 仅作为播放器回调缺失时的回退.
 *
 * 优先使用 URL, 其次读取页面初始状态. 不发起额外请求.
 */
export const getCurrentBvid = (rawUrl: string = location.href): string | null => {
  const pathMatch = rawUrl.match(BVID_IN_PATH)
  if (pathMatch) {
    return pathMatch[1]
  }

  const avidMatch = rawUrl.match(AVID_IN_PATH)
  if (avidMatch) {
    const bvid = aidToBvid(avidMatch[1])
    if (bvid) {
      return bvid
    }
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

  const state = readInitialState()
  const candidates = [state?.bvid, state?.videoData?.bvid, state?.epInfo?.bvid]
  for (const candidate of candidates) {
    if (isBvid(candidate)) {
      return candidate
    }
  }

  const aids = [state?.aid, state?.videoData?.aid, state?.epInfo?.aid]
  for (const candidate of aids) {
    const bvid = aidToBvid(candidate)
    if (bvid) {
      return bvid
    }
  }

  return null
}

/**
 * 优先使用播放器回调的 aid 计算 BVID.
 *
 * aid 与 BVID 是同一编号的两种表示, 因此 av 页, 连播页和番剧页
 * 都能在不额外请求接口的情况下得到稳定的 BVID.
 */
export const resolveBvid = (aid: unknown): string | null => aidToBvid(aid) ?? getCurrentBvid()

/** 从页面初始状态读取当前 cid, 仅在播放器回调缺失时使用 */
export const getCurrentCid = (): string | null => {
  const state = readInitialState()
  const candidates = [state?.cid, state?.videoData?.cid, state?.epInfo?.cid]
  for (const candidate of candidates) {
    const cid = toCid(candidate)
    if (cid) {
      return cid
    }
  }
  return null
}

const toUploaderMid = (value: unknown): string | null => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value !== 'string') {
    return null
  }
  const text = value.trim()
  return /^[1-9]\d*$/.test(text) ? text : null
}

const getStateBvids = (state: any): string[] =>
  [state?.bvid, state?.videoData?.bvid, state?.epInfo?.bvid].filter(isBvid)

/**
 * 读取当前视频 UP 主的 mid, 供本地片头规则使用.
 *
 * 页面初始状态在单页切换时可能仍是上一个视频的数据, 因此传入当前 BVID
 * 进行校验; 不匹配时改读播放器主页链接. 不发起额外请求.
 */
export const getUploaderMid = (expectedBvid?: string | null): string | null => {
  const state = readInitialState()
  const stateBvids = getStateBvids(state)
  const stateMatches = stateBvids.length === 0 || !expectedBvid || stateBvids.includes(expectedBvid)

  if (stateMatches) {
    const candidates = [
      state?.videoData?.owner?.mid,
      state?.upData?.mid,
      state?.epInfo?.upInfo?.mid,
      state?.epInfo?.upMid,
      state?.mediaInfo?.upInfo?.mid,
    ]
    for (const candidate of candidates) {
      const mid = toUploaderMid(candidate)
      if (mid) {
        return mid
      }
    }
  }

  if (typeof document === 'undefined') {
    return null
  }
  const links = document.querySelectorAll<HTMLAnchorElement>(
    '.up-info-container a.up-name, .up-info-container a.up-avatar, .membersinfo-upcard > a.avatar, #v_upinfo a.up-name',
  )
  for (const link of Array.from(links)) {
    const match = link.getAttribute('href')?.match(/space\.bilibili\.com\/([1-9]\d*)/)
    if (match) {
      return match[1]
    }
  }
  return null
}
