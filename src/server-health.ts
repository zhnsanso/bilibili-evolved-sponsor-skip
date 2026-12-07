import { SERVER_BACKOFF_STEPS, SERVER_HEALTH_STORAGE_KEY } from './constants'

interface ServerHealth {
  failures: number
  /** 冷却结束时间戳 */
  until: number
}

const memory = new Map<string, ServerHealth>()
let loaded = false

const storage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

const load = () => {
  if (loaded) {
    return
  }
  loaded = true
  const store = storage()
  if (!store) {
    return
  }
  try {
    const raw = store.getItem(SERVER_HEALTH_STORAGE_KEY)
    if (!raw) {
      return
    }
    const data = JSON.parse(raw) as Record<string, ServerHealth>
    for (const [server, entry] of Object.entries(data)) {
      if (
        entry &&
        typeof entry.failures === 'number' &&
        Number.isFinite(entry.failures) &&
        typeof entry.until === 'number' &&
        Number.isFinite(entry.until)
      ) {
        memory.set(server, { failures: entry.failures, until: entry.until })
      }
    }
  } catch {
    // 存储损坏时按「没有历史失败」处理
  }
}

const persist = () => {
  const store = storage()
  if (!store) {
    return
  }
  try {
    store.setItem(SERVER_HEALTH_STORAGE_KEY, JSON.stringify(Object.fromEntries(memory)))
  } catch {
    // 隐私模式或配额不足时保留内存状态
  }
}

/** 返回服务器冷却结束时间; 未处于冷却时返回 0 */
export const getServerCooldown = (server: string): number => {
  load()
  const entry = memory.get(server)
  return entry && entry.until > Date.now() ? entry.until : 0
}

/** 记录一次失败, 返回本次冷却结束时间 */
export const noteServerFailure = (server: string): number => {
  load()
  const failures = (memory.get(server)?.failures ?? 0) + 1
  const step = SERVER_BACKOFF_STEPS[Math.min(failures - 1, SERVER_BACKOFF_STEPS.length - 1)]
  const until = Date.now() + step
  memory.set(server, { failures, until })
  persist()
  return until
}

export const noteServerSuccess = (server: string) => {
  load()
  if (memory.delete(server)) {
    persist()
  }
}

export const clearServerHealth = () => {
  loaded = true
  memory.clear()
  persist()
}
