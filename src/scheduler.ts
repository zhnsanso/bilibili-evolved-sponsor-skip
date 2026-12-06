import { playerAgent } from '@/components/video/player-agent'
import { videoChange } from '@/core/observer'
import { Toast } from '@/core/toast'
import { fetchSegmentsForBvid } from './api'
import { getCurrentCid, resolveBvid, toCid } from './bvid'
import { CATEGORY_LABELS, UNDO_WINDOW } from './constants'
import { SponsorMarkers } from './markers'
import { SponsorNotice } from './notice'
import type { SponsorSkipOptions } from './options'
import type { SponsorSegment } from './types'
import { formatTime, normalizeServer, parseCategories } from './utils'

type SegmentAction = 'skip' | 'mute'

interface LastAction {
  kind: SegmentAction
  ids: string[]
  from: number
  at: number
}

interface MuteState {
  ids: string[]
  start: number
  until: number
  /** 进入片段前的静音状态, 离开时恢复 */
  wasMuted: boolean
}

export class SponsorSkipper {
  private readonly options: SponsorSkipOptions
  private readonly abortController = new AbortController()
  private readonly notice: SponsorNotice
  private readonly markers = new SponsorMarkers()

  private disposed = false
  private generation = 0
  private bvid: string | null = null
  private cid: string | null = null

  private segments: SponsorSegment[] = []
  private cancelled = new Set<string>()
  private skipped = new Set<string>()
  private lastTime = -1
  private lastAction: LastAction | null = null
  private muteState: MuteState | null = null

  private categoriesSource = ''
  private categories = new Set<string>()
  private uiOptionsSource = ''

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
    this.uiOptionsSource = this.uiOptionsKey()
    this.notice = new SponsorNotice(async () => {
      const area = await playerAgent.query.playerArea()
      return area ?? null
    })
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
    this.restoreMute()
    this.notice.dispose()
    this.markers.dispose()
    this.unbindVideo()
    this.segments = []
    this.cancelled.clear()
    this.skipped.clear()
    this.lastAction = null
    this.bvid = null
    this.cid = null
    this.lastTime = -1
  }

  private onVideoChange = async ({ aid, cid }: { aid?: unknown; cid?: unknown }) => {
    if (this.disposed) {
      return
    }
    const generation = ++this.generation

    this.restoreMute()
    this.notice.hide()
    this.markers.cancel()
    this.bvid = resolveBvid(aid)
    this.cid = toCid(cid) ?? getCurrentCid()
    this.segments = []
    this.cancelled.clear()
    this.skipped.clear()
    this.lastAction = null
    this.seeking = false
    this.clearSkipTimer()
    this.unbindVideo()
    this.lastTime = this.initialLastTime(this.getCurrentTime())

    if (!this.bvid) {
      this.log('当前页面没有可解析的 BVID')
      return
    }

    this.bindVideo(generation).catch((error: unknown) => {
      this.log('绑定视频元素失败', error)
    })

    try {
      const server = normalizeServer(this.options.server)
      const segments = await fetchSegmentsForBvid(this.bvid, server, this.cid ?? undefined)
      if (this.disposed || generation !== this.generation) {
        return
      }
      this.segments = segments
      this.lastTime = this.initialLastTime(this.getCurrentTime())
      this.refreshMarkers()
      this.log(`BVID ${this.bvid} CID ${this.cid ?? '未知'} 加载 ${segments.length} 个片段`)
    } catch (error) {
      if (!this.disposed && generation === this.generation) {
        this.log(`BVID ${this.bvid} 片段加载失败`, error)
      }
    }
  }

  private ensureVideoElement = () => {
    if (this.disposed || !this.bvid) {
      return
    }
    const current = playerAgent.query.video.element.sync()
    if (current && current !== this.boundElement) {
      this.bindVideo(this.generation).catch((error: unknown) => {
        this.log('绑定视频元素失败', error)
      })
      return
    }
    if (this.markers.needsRemount()) {
      this.refreshMarkers()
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
      element.addEventListener('volumechange', this.onVolumeChange)
      element.addEventListener('durationchange', this.onDurationChange)
      this.lastTime = this.initialLastTime(this.getCurrentTime())
      this.refreshMarkers()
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
    element.removeEventListener('volumechange', this.onVolumeChange)
    element.removeEventListener('durationchange', this.onDurationChange)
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
    this.checkPlayback()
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
    this.refreshMarkers()
  }

  private onDurationChange = () => {
    this.refreshMarkers()
  }

  private onVolumeChange = () => {
    const state = this.muteState
    const video = this.boundElement as HTMLVideoElement | null
    if (!state || !video || video.muted) {
      return
    }
    // 用户在静音片段中手动打开声音, 视为本次播放不再需要静音.
    for (const id of state.ids) {
      this.cancelled.add(id)
    }
    this.muteState = null
    if (this.lastAction?.kind === 'mute') {
      this.lastAction = null
      this.notice.hide()
    }
    this.log('用户手动取消静音')
  }

  private checkPlayback() {
    if (this.disposed || !this.bvid) {
      return
    }
    const current = this.getCurrentTime()
    if (!Number.isFinite(current)) {
      return
    }

    const previous = this.lastTime
    const categories = this.getEnabledCategories()
    this.syncUiOptions()
    const blocked = this.seeking || this.isPaused() || this.skipInProgress
    this.updateMute(current, previous, categories, !blocked)

    if (this.seeking) {
      this.lastTime = current
      return
    }
    this.lastTime = current
    if (blocked) {
      return
    }

    this.pruneSkipped(current)
    const segment = this.findSegmentAt(current, categories, 'skip')
    if (!segment) {
      return
    }
    if (!this.isNaturalEntry(segment, previous, current)) {
      return
    }
    this.performSkip(segment, current, categories)
  }

  private findSegmentAt(
    current: number,
    categories: Set<string>,
    action: SegmentAction,
  ): SponsorSegment | null {
    return (
      this.segments.find(segment => {
        if (segment.actionType !== action) {
          return false
        }
        if (!categories.has(segment.category)) {
          return false
        }
        if (current < segment.start || current >= segment.end) {
          return false
        }
        if (this.cancelled.has(segment.uuid)) {
          return false
        }
        if (action === 'skip' && this.skipped.has(segment.uuid)) {
          return false
        }
        return true
      }) ?? null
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

  private updateMute(
    current: number,
    previous: number,
    categories: Set<string>,
    allowStart: boolean,
  ) {
    if (this.options.muteSegments === false) {
      this.restoreMute()
      return
    }

    const state = this.muteState
    if (state) {
      if (current < state.start - 0.5 || current >= state.until - 0.05) {
        this.restoreMute()
        return
      }
      const group = this.findSegmentAt(current, categories, 'mute')
      if (group) {
        const merged = this.mergeMute(group, this.muteLimit(), categories)
        if (merged.until > state.until) {
          state.until = merged.until
          for (const id of merged.ids) {
            if (!state.ids.includes(id)) {
              state.ids.push(id)
            }
          }
        }
      }
      return
    }

    if (!allowStart) {
      return
    }
    const segment = this.findSegmentAt(current, categories, 'mute')
    if (!segment || !this.isNaturalEntry(segment, previous, current)) {
      return
    }
    this.startMute(segment, current, categories)
  }

  private startMute(segment: SponsorSegment, current: number, categories: Set<string>) {
    const video = this.boundElement as HTMLVideoElement | null
    if (!video) {
      return
    }
    const { ids, until } = this.mergeMute(segment, this.muteLimit(), categories)
    this.muteState = { ids, start: segment.start, until, wasMuted: video.muted }
    video.muted = true
    this.lastAction = { kind: 'mute', ids, from: current, at: Date.now() }
    this.log(`静音 ${formatTime(current)} -> ${formatTime(until)}`, ids)
    this.showNotice('mute', segment.category, current, until)
  }

  private restoreMute() {
    const state = this.muteState
    if (!state) {
      return
    }
    this.muteState = null
    const video = this.boundElement as HTMLVideoElement | null
    if (!video) {
      return
    }
    if (state.wasMuted) {
      video.muted = true
    } else if (video.muted) {
      video.muted = false
    }
  }

  private mergeMute(first: SponsorSegment, limit: number, categories: Set<string>) {
    const ids = new Set<string>([first.uuid])
    let until = Math.min(first.end, limit)
    let changed = true
    while (changed) {
      changed = false
      for (const segment of this.segments) {
        if (segment.actionType !== 'mute') {
          continue
        }
        if (!categories.has(segment.category)) {
          continue
        }
        if (this.cancelled.has(segment.uuid)) {
          continue
        }
        if (segment.start <= until + 0.05 && segment.end > until) {
          until = Math.min(segment.end, limit)
          if (!ids.has(segment.uuid)) {
            ids.add(segment.uuid)
            changed = true
          }
        }
      }
    }
    return { ids: Array.from(ids), until }
  }

  private muteLimit() {
    const duration = this.getDuration()
    return duration > 0 ? duration : Number.POSITIVE_INFINITY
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

    this.lastAction = { kind: 'skip', ids, from, at: Date.now() }
    this.lastTime = target
    this.skipInProgress = true
    window.clearTimeout(this.skipTimer)
    this.skipTimer = window.setTimeout(() => {
      this.skipInProgress = false
    }, 1500)

    this.log(`跳过 ${formatTime(from)} -> ${formatTime(target)}`, ids)
    this.seekTo(target)
    this.updateMute(target, from, categories, false)

    if (this.options.showNotice !== false) {
      this.showNotice('skip', segment.category, from, target)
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

  private showNotice(kind: SegmentAction, category: string, from: number, to: number) {
    if (this.options.showNotice === false) {
      return
    }
    const label = CATEGORY_LABELS[category] ?? '片段'
    this.notice
      .show({
        kind,
        label,
        from,
        to,
        onUndo: () => {
          this.undoLast()
        },
      })
      .catch((error: unknown) => {
        this.log('显示提示失败', error)
      })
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
    if (!this.undoLast()) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  private undoLast() {
    const last = this.lastAction
    if (!last) {
      return false
    }
    if (Date.now() - last.at > UNDO_WINDOW) {
      this.lastAction = null
      return false
    }

    this.lastAction = null
    for (const id of last.ids) {
      this.cancelled.add(id)
      this.skipped.delete(id)
    }
    this.notice.hide()

    if (last.kind === 'skip') {
      this.lastTime = last.from
      this.skipInProgress = true
      window.clearTimeout(this.skipTimer)
      this.skipTimer = window.setTimeout(() => {
        this.skipInProgress = false
      }, 1500)
      this.seekTo(last.from)
      Toast.info('已撤销跳过', '赞助片段跳过', 2000)
    } else {
      this.restoreMute()
      Toast.info('已撤销静音', '赞助片段跳过', 2000)
    }
    return true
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
      this.refreshMarkers()
    }
    return this.categories
  }

  private uiOptionsKey() {
    return `${this.options.muteSegments !== false}|${this.options.showProgressMarkers !== false}`
  }

  private syncUiOptions() {
    const key = this.uiOptionsKey()
    if (key === this.uiOptionsSource) {
      return
    }
    this.uiOptionsSource = key
    if (this.options.muteSegments === false) {
      this.restoreMute()
    }
    this.refreshMarkers()
  }

  private refreshMarkers() {
    if (
      this.disposed ||
      this.options.showProgressMarkers === false ||
      !this.bvid ||
      this.segments.length === 0
    ) {
      this.markers.cancel()
      return
    }
    const duration = this.getDuration()
    if (!(duration > 0)) {
      this.markers.cancel()
      return
    }
    this.markers.render(this.segments, duration, this.categories).catch((error: unknown) => {
      this.log('绘制进度条标记失败', error)
    })
  }

  private log(...args: unknown[]) {
    if (this.options.debug) {
      console.info('[sponsorSkip]', ...args)
    }
  }
}
