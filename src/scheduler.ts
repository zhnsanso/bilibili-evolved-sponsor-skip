import { playerAgent } from '@/components/video/player-agent'
import { videoChange } from '@/core/observer'
import { Toast } from '@/core/toast'
import { fetchSegmentsForBvid } from './api'
import { getCurrentBvid } from './bvid'
import { CATEGORY_LABELS, NOTICE_DURATION, UNDO_WINDOW } from './constants'
import type { SponsorSkipOptions } from './options'
import type { SponsorSegment } from './types'
import { formatTime, normalizeServer, parseCategories } from './utils'

interface LastSkip {
  ids: string[]
  from: number
  at: number
}

export class SponsorSkipper {
  private readonly options: SponsorSkipOptions
  private readonly abortController = new AbortController()

  private disposed = false
  private generation = 0
  private bvid: string | null = null
  private cid: string | null = null

  private segments: SponsorSegment[] = []
  private cancelled = new Set<string>()
  private skipped = new Set<string>()
  private lastTime = -1
  private lastSkip: LastSkip | null = null

  private categoriesSource = ''
  private categories = new Set<string>()

  private boundElement: HTMLElement | null = null
  private seeking = false
  private skipInProgress = false

  private elementTimer = 0
  private seekingTimer = 0
  private skipTimer = 0

  constructor(options: SponsorSkipOptions) {
    this.options = options
    this.categoriesSource =
      typeof options.enabledCategories === 'string' ? options.enabledCategories : ''
    this.categories = parseCategories(options.enabledCategories)
  }

  start() {
    if (this.disposed) {
      return
    }
    window.addEventListener('keydown', this.onKeyDown, true)
    this.elementTimer = window.setInterval(this.ensureVideoElement, 3000)
    videoChange(this.onVideoChange, { signal: this.abortController.signal }).catch(
      (error: unknown) => {
        this.log('videoChange 监听失败', error)
      },
    )
  }

  dispose() {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.generation += 1
    this.abortController.abort()
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.clearInterval(this.elementTimer)
    window.clearTimeout(this.seekingTimer)
    window.clearTimeout(this.skipTimer)
    this.elementTimer = 0
    this.seekingTimer = 0
    this.skipTimer = 0
    this.unbindVideo()
    this.segments = []
    this.cancelled.clear()
    this.skipped.clear()
    this.lastSkip = null
    this.bvid = null
    this.cid = null
    this.lastTime = -1
  }

  private onVideoChange = async ({ cid }: { aid: string; cid: string }) => {
    if (this.disposed) {
      return
    }
    const bvid = getCurrentBvid()
    const generation = ++this.generation

    this.bvid = bvid
    this.cid = typeof cid === 'string' && cid.length > 0 ? cid : null
    this.segments = []
    this.cancelled.clear()
    this.skipped.clear()
    this.lastSkip = null
    this.seeking = false
    this.clearSkipTimer()
    this.unbindVideo()
    this.lastTime = this.initialLastTime(this.getCurrentTime())

    if (!bvid) {
      this.log('当前页面没有可解析的 BVID')
      return
    }

    this.bindVideo(generation)

    try {
      const server = normalizeServer(this.options.server)
      const segments = await fetchSegmentsForBvid(bvid, server, this.cid ?? undefined)
      if (this.disposed || generation !== this.generation) {
        return
      }
      this.segments = segments
      this.lastTime = this.initialLastTime(this.getCurrentTime())
      this.log(`BVID ${bvid} CID ${this.cid ?? '未知'} 加载 ${segments.length} 个可跳过片段`)
    } catch (error) {
      if (!this.disposed && generation === this.generation) {
        this.log(`BVID ${bvid} 片段加载失败`, error)
      }
    }
  }

  private ensureVideoElement = () => {
    if (this.disposed || !this.bvid) {
      return
    }
    const current = playerAgent.query.video.element.sync()
    if (current && current !== this.boundElement) {
      this.bindVideo(this.generation)
    }
  }

  private async bindVideo(generation: number) {
    try {
      const element = await playerAgent.query.video.element()
      if (this.disposed || generation !== this.generation || !element) {
        return
      }
      if (this.boundElement === element) {
        return
      }
      this.unbindVideo()
      this.boundElement = element
      element.addEventListener('timeupdate', this.onTimeUpdate)
      element.addEventListener('seeking', this.onSeeking)
      element.addEventListener('seeked', this.onSeeked)
      element.addEventListener('play', this.onPlay)
      element.addEventListener('pause', this.onPause)
      element.addEventListener('loadedmetadata', this.onLoadedMetadata)
      this.lastTime = this.initialLastTime(this.getCurrentTime())
    } catch (error) {
      this.log('绑定视频元素失败', error)
    }
  }

  private unbindVideo() {
    const element = this.boundElement
    if (!element) {
      return
    }
    element.removeEventListener('timeupdate', this.onTimeUpdate)
    element.removeEventListener('seeking', this.onSeeking)
    element.removeEventListener('seeked', this.onSeeked)
    element.removeEventListener('play', this.onPlay)
    element.removeEventListener('pause', this.onPause)
    element.removeEventListener('loadedmetadata', this.onLoadedMetadata)
    this.boundElement = null
  }

  private onTimeUpdate = () => {
    this.checkPlayback()
  }

  private onSeeking = () => {
    this.seeking = true
    this.lastTime = this.getCurrentTime()
    window.clearTimeout(this.seekingTimer)
    this.seekingTimer = window.setTimeout(() => {
      this.seeking = false
    }, 1500)
  }

  private onSeeked = () => {
    window.clearTimeout(this.seekingTimer)
    this.seeking = false
    this.lastTime = this.initialLastTime(this.getCurrentTime())
    this.clearSkipTimer()
  }

  private onPlay = () => {
    window.clearTimeout(this.seekingTimer)
    this.seeking = false
    this.lastTime = this.initialLastTime(this.getCurrentTime())
  }

  private onPause = () => {
    this.lastTime = this.getCurrentTime()
  }

  private onLoadedMetadata = () => {
    this.lastTime = this.initialLastTime(this.getCurrentTime())
  }

  private checkPlayback() {
    if (this.disposed || !this.bvid || this.segments.length === 0) {
      return
    }
    if (this.seeking) {
      this.lastTime = this.getCurrentTime()
      return
    }

    const current = this.getCurrentTime()
    if (!Number.isFinite(current)) {
      return
    }
    const previous = this.lastTime
    this.lastTime = current

    if (this.isPaused() || this.skipInProgress) {
      return
    }

    this.pruneSkipped(current)
    const categories = this.getEnabledCategories()
    const segment = this.findSegmentAt(current, categories)
    if (!segment) {
      return
    }
    if (!this.isNaturalEntry(segment, previous, current)) {
      return
    }
    this.performSkip(segment, current, categories)
  }

  private findSegmentAt(current: number, categories: Set<string>): SponsorSegment | null {
    return (
      this.segments.find(
        segment =>
          segment.actionType === 'skip' &&
          categories.has(segment.category) &&
          current >= segment.start &&
          current < segment.end &&
          !this.cancelled.has(segment.uuid) &&
          !this.skipped.has(segment.uuid),
      ) ?? null
    )
  }

  private isNaturalEntry(segment: SponsorSegment, previous: number, current: number) {
    if (current < segment.start) {
      return false
    }
    if (this.options.aggressive) {
      return true
    }
    if (!Number.isFinite(previous) || previous < 0) {
      return true
    }
    // 上一次采样仍在片段起点之前, 说明是自然播放越过起点, 而不是主动 seek 进入.
    return previous < segment.start
  }

  private performSkip(segment: SponsorSegment, from: number, categories: Set<string>) {
    const duration = this.getDuration()
    const limit = duration > 0 ? Math.max(0, duration - 0.1) : Number.POSITIVE_INFINITY
    const { ids, target } = this.mergeSkip(segment, limit, categories)

    for (const id of ids) {
      this.skipped.add(id)
    }
    if (!(target > from + 0.05)) {
      return
    }

    this.lastSkip = { ids, from, at: Date.now() }
    this.lastTime = target
    this.skipInProgress = true
    window.clearTimeout(this.skipTimer)
    this.skipTimer = window.setTimeout(() => {
      this.skipInProgress = false
    }, 1500)

    this.log(`跳过 ${formatTime(from)} -> ${formatTime(target)}`, ids)
    this.seekTo(target)

    if (this.options.showNotice) {
      const label = CATEGORY_LABELS[segment.category] ?? '片段'
      Toast.info(
        `已跳过「${label}」 ${formatTime(from)}–${formatTime(target)}，按 Alt+Z 撤销`,
        '赞助片段跳过',
        NOTICE_DURATION,
      )
    }
  }

  private mergeSkip(first: SponsorSegment, limit: number, categories: Set<string>) {
    const ids = new Set<string>([first.uuid])
    let target = Math.min(first.end, limit)
    let changed = true
    while (changed) {
      changed = false
      for (const segment of this.segments) {
        if (segment.actionType !== 'skip') {
          continue
        }
        if (!categories.has(segment.category)) {
          continue
        }
        if (this.cancelled.has(segment.uuid)) {
          continue
        }
        if (segment.start <= target + 0.05 && segment.end > target) {
          target = Math.min(segment.end, limit)
          if (!ids.has(segment.uuid)) {
            ids.add(segment.uuid)
            changed = true
          }
        }
      }
    }
    return { ids: Array.from(ids), target }
  }

  private pruneSkipped(current: number) {
    if (this.skipped.size === 0) {
      return
    }
    for (const segment of this.segments) {
      if (segment.start > current + 0.5) {
        this.skipped.delete(segment.uuid)
      }
    }
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || !event.altKey || event.ctrlKey || event.metaKey) {
      return
    }
    if (event.key.toLowerCase() !== 'z') {
      return
    }
    const target = event.target as HTMLElement | null
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return
    }

    const last = this.lastSkip
    if (!last) {
      return
    }
    if (Date.now() - last.at > UNDO_WINDOW) {
      this.lastSkip = null
      return
    }

    event.preventDefault()
    event.stopPropagation()
    this.lastSkip = null
    for (const id of last.ids) {
      this.cancelled.add(id)
      this.skipped.delete(id)
    }
    this.lastTime = last.from
    this.skipInProgress = true
    window.clearTimeout(this.skipTimer)
    this.skipTimer = window.setTimeout(() => {
      this.skipInProgress = false
    }, 1500)
    this.seekTo(last.from)
    Toast.info('已撤销跳过', '赞助片段跳过', 2000)
  }

  private seekTo(time: number) {
    let seeked: number | null = null
    try {
      seeked = playerAgent.seek(time)
    } catch (error) {
      this.log('调用播放器跳转失败', error)
    }
    if (seeked === null) {
      const element = this.boundElement as any
      if (element) {
        try {
          element.currentTime = time
        } catch (error) {
          this.log('设置 currentTime 失败', error)
        }
      }
    }
  }

  private getCurrentTime(): number {
    const element = this.boundElement as any
    const direct = element?.currentTime
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return direct
    }
    try {
      const native = playerAgent.nativeApi as any
      const value = native?.getCurrentTime?.()
      if (typeof value === 'number' && Number.isFinite(value)) {
        return value
      }
    } catch {
      // 播放器 API 尚未就绪
    }
    return 0
  }

  private getDuration(): number {
    const element = this.boundElement as any
    const direct = element?.duration
    if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
      return direct
    }
    try {
      const native = playerAgent.nativeApi as any
      const value = native?.getDuration?.()
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return value
      }
    } catch {
      // 播放器 API 尚未就绪
    }
    return 0
  }

  private isPaused() {
    const element = this.boundElement as any
    return typeof element?.paused === 'boolean' ? element.paused : false
  }

  private initialLastTime(current: number) {
    return current <= 1 ? -1 : current
  }

  private clearSkipTimer() {
    window.clearTimeout(this.skipTimer)
    this.skipTimer = 0
    this.skipInProgress = false
  }

  private getEnabledCategories() {
    const source =
      typeof this.options.enabledCategories === 'string' ? this.options.enabledCategories : ''
    if (source !== this.categoriesSource) {
      this.categoriesSource = source
      this.categories = parseCategories(source)
    }
    return this.categories
  }

  private log(...args: unknown[]) {
    if (this.options.debug) {
      console.info('[sponsorSkip]', ...args)
    }
  }
}
