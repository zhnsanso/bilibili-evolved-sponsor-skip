import { playerAgent } from '@/components/video/player-agent'
import { videoChange } from '@/core/observer'
import { Toast } from '@/core/toast'
import { fetchSegmentsForBvid } from './api'
import { getCurrentCid, getUploaderMid, resolveBvid, toCid } from './bvid'
import {
  CATEGORY_LABELS,
  SKIP_NOW_WINDOW,
  UNDO_WINDOW,
  UPLOADER_GUARD_WINDOW,
  UPLOADER_START_WINDOW,
} from './constants'
import { SponsorMarkers, type MarkerSegment } from './markers'
import { SponsorNotice, type NoticeAction, type NoticeButton } from './notice'
import type { SponsorSkipOptions } from './options'
import type { CategoryMode, NoticeStyle, SponsorSegment } from './types'
import {
  filterShortSegments,
  formatTime,
  parseCategoryModes,
  parseServers,
  parseUploaderRules,
  toNonNegativeNumber,
} from './utils'

type SegmentAction = 'skip' | 'mute'
type ActiveKind = 'manual' | 'advance' | 'overlay' | 'post'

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
  /** 用户通过手动模式启动 */
  manual: boolean
}

interface ActiveNotice {
  kind: ActiveKind
  id: string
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
  private uploaderMid: string | null = null

  private rawSegments: SponsorSegment[] = []
  private segments: SponsorSegment[] = []
  private uploaderSegment: SponsorSegment | null = null
  private modes = new Map<string, CategoryMode>()
  private uploaderRules = new Map<string, number>()
  private settingsKeyValue = ''

  private cancelled = new Set<string>()
  private skipped = new Set<string>()
  private advanceShown = new Set<string>()
  private overlayShown = new Set<string>()

  private lastTime = -1
  private lastAction: LastAction | null = null
  private muteState: MuteState | null = null
  private activeNotice: ActiveNotice | null = null
  private undoNoticeUntil = 0
  private uploaderGuardUntil = 0
  private uploaderRetries = 0

  private boundElement: HTMLElement | null = null
  private seeking = false
  private skipInProgress = false

  private elementTimer = 0
  private seekingTimer = 0
  private skipTimer = 0

  constructor(options: SponsorSkipOptions) {
    this.options = options
    this.notice = new SponsorNotice(async () => {
      const area = await playerAgent.query.playerArea()
      return area ?? null
    })
    this.refreshSettings(true)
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
    this.hideNotice()
    this.notice.dispose()
    this.markers.dispose()
    this.unbindVideo()
    this.rawSegments = []
    this.segments = []
    this.uploaderSegment = null
    this.uploaderMid = null
    this.cancelled.clear()
    this.skipped.clear()
    this.advanceShown.clear()
    this.overlayShown.clear()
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
    this.hideNotice()
    this.markers.cancel()
    this.bvid = resolveBvid(aid)
    this.cid = toCid(cid) ?? getCurrentCid()
    this.uploaderMid = null
    this.rawSegments = []
    this.segments = []
    this.uploaderSegment = null
    this.uploaderGuardUntil = 0
    this.uploaderRetries = 0
    this.cancelled.clear()
    this.skipped.clear()
    this.advanceShown.clear()
    this.overlayShown.clear()
    this.lastAction = null
    this.seeking = false
    this.clearSkipTimer()
    this.unbindVideo()
    this.lastTime = this.initialLastTime(this.getCurrentTime())
    this.refreshSettings(true)

    if (!this.bvid) {
      this.log('当前页面没有可解析的 BVID')
      return
    }

    this.bindVideo(generation).catch((error: unknown) => {
      this.log('绑定视频元素失败', error)
    })

    try {
      const servers = parseServers(this.options.servers, this.options.server)
      const segments = await fetchSegmentsForBvid(this.bvid, servers, this.cid ?? undefined)
      if (this.disposed || generation !== this.generation) {
        return
      }
      this.rawSegments = segments
      this.rebuildSegments()
      this.refreshMarkers()
      this.lastTime = this.initialLastTime(this.getCurrentTime())
      this.log(
        `BVID ${this.bvid} CID ${this.cid ?? '未知'} 加载 ${segments.length} 个片段 (${servers.join(
          ', ',
        )})`,
      )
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
    this.resolveUploaderMid()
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

  private resolveUploaderMid() {
    const mid = getUploaderMid(this.bvid)
    if (!mid || mid === this.uploaderMid) {
      return
    }
    this.uploaderMid = mid
    this.rebuildSegments()
    this.refreshMarkers()
    this.log(`解析到 UP 主 mid: ${mid}`)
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
    this.resolveUploaderMid()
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
      this.hideNotice('post')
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
    this.refreshSettings()
    const paused = this.isPaused()
    const blocked = this.seeking || paused || this.skipInProgress
    this.updateMute(current, previous, !this.seeking && !paused && !this.skipInProgress)

    if (this.seeking) {
      this.lastTime = current
      return
    }
    this.lastTime = current
    this.markers.setActive(current)

    if (!this.skipInProgress) {
      this.maybeRetryUploaderIntro(current)
      this.pruneSkipped(current)
      if (!blocked) {
        this.handleSkipAt(current, previous)
      }
    }
    this.updateSegmentNotices(current)
  }

  private refreshSettings(force = false) {
    const key = [
      this.options.enabledCategories,
      this.options.categoryModes,
      this.options.minSkipDuration,
      this.options.minMuteDuration,
      this.options.muteSegments,
      this.options.showProgressMarkers,
      this.options.uploaderIntroRules,
    ].join('|')
    if (!force && key === this.settingsKeyValue) {
      return
    }
    this.settingsKeyValue = key
    this.modes = parseCategoryModes(this.options.enabledCategories, this.options.categoryModes)
    this.uploaderRules = new Map(
      parseUploaderRules(this.options.uploaderIntroRules).map(rule => [rule.mid, rule.seconds]),
    )
    if (this.options.muteSegments === false) {
      this.restoreMute()
    }
    this.rebuildSegments()
    this.refreshMarkers()
  }

  private rebuildSegments() {
    const filtered = filterShortSegments(
      this.rawSegments,
      toNonNegativeNumber(this.options.minSkipDuration),
      toNonNegativeNumber(this.options.minMuteDuration),
    )
    this.uploaderSegment = this.createUploaderSegment()
    this.segments = (this.uploaderSegment ? [this.uploaderSegment, ...filtered] : filtered).sort(
      (a, b) => a.start - b.start || a.end - b.end,
    )
  }

  private createUploaderSegment(): SponsorSegment | null {
    if (!this.uploaderMid) {
      return null
    }
    const seconds = this.uploaderRules.get(this.uploaderMid)
    if (!seconds || seconds <= 0) {
      return null
    }
    return {
      uuid: `uploader-intro:${this.uploaderMid}`,
      start: 0,
      end: seconds,
      category: 'intro',
      actionType: 'skip',
      source: 'uploader',
    }
  }

  private getMode(segment: SponsorSegment): CategoryMode {
    if (segment.source === 'uploader') {
      return 'auto'
    }
    return this.modes.get(segment.category) ?? 'off'
  }

  private findSegmentAt(
    current: number,
    action: SegmentAction,
    requiredMode?: CategoryMode,
  ): SponsorSegment | null {
    for (const segment of this.segments) {
      if (segment.actionType !== action) {
        continue
      }
      if (!(current >= segment.start && current < segment.end)) {
        continue
      }
      if (this.cancelled.has(segment.uuid)) {
        continue
      }
      if (action === 'skip' && this.skipped.has(segment.uuid)) {
        continue
      }
      if (requiredMode && this.getMode(segment) !== requiredMode) {
        continue
      }
      return segment
    }
    return null
  }

  private findManualAt(current: number): SponsorSegment | null {
    for (const segment of this.segments) {
      if (!(current >= segment.start && current < segment.end)) {
        continue
      }
      if (this.cancelled.has(segment.uuid) || this.getMode(segment) !== 'manual') {
        continue
      }
      if (segment.actionType === 'skip' && this.skipped.has(segment.uuid)) {
        continue
      }
      if (segment.actionType === 'mute' && this.options.muteSegments === false) {
        continue
      }
      if (segment.actionType === 'mute' && this.muteState?.ids.includes(segment.uuid)) {
        continue
      }
      return segment
    }
    return null
  }

  private findOverlayAt(current: number): SponsorSegment | null {
    return (
      this.segments.find(segment => {
        if (!(current >= segment.start && current < segment.end)) {
          return false
        }
        if (this.cancelled.has(segment.uuid) || this.getMode(segment) !== 'overlay') {
          return false
        }
        return segment.actionType === 'skip' || segment.actionType === 'mute'
      }) ?? null
    )
  }

  private findAdvance(current: number): SponsorSegment | null {
    const seconds = Math.min(10, toNonNegativeNumber(this.options.advanceNoticeSeconds))
    if (!(seconds > 0)) {
      return null
    }
    let best: SponsorSegment | null = null
    for (const segment of this.segments) {
      if (segment.actionType !== 'skip' || this.cancelled.has(segment.uuid)) {
        continue
      }
      if (this.skipped.has(segment.uuid) || this.getMode(segment) === 'off') {
        continue
      }
      const mode = this.getMode(segment)
      if (mode !== 'auto' && mode !== 'manual') {
        continue
      }
      if (segment.start <= current + 0.01) {
        continue
      }
      if (segment.start - current > seconds) {
        continue
      }
      if (!best || segment.start < best.start) {
        best = segment
      }
    }
    return best
  }

  private updateSegmentNotices(current: number) {
    const manual = this.findManualAt(current)
    if (manual) {
      if (this.activeNotice?.kind !== 'manual' || this.activeNotice.id !== manual.uuid) {
        this.showManualNotice(manual)
      }
      return
    }
    if (this.activeNotice?.kind === 'manual') {
      this.hideNotice('manual')
    }

    const advance = this.findAdvance(current)
    if (advance) {
      if (!this.advanceShown.has(advance.uuid) && Date.now() >= this.undoNoticeUntil) {
        this.showAdvanceNotice(advance)
      }
      if (this.activeNotice?.kind === 'advance' && this.activeNotice.id !== advance.uuid) {
        this.hideNotice('advance')
      }
      return
    }
    if (this.activeNotice?.kind === 'advance') {
      this.hideNotice('advance')
    }
    if (Date.now() < this.undoNoticeUntil) {
      return
    }
    const overlay = this.findOverlayAt(current)
    if (overlay && !this.overlayShown.has(overlay.uuid)) {
      this.showOverlayNotice(overlay)
    }
  }

  private showManualNotice(segment: SponsorSegment) {
    const label = CATEGORY_LABELS[segment.category] ?? '片段'
    const action = segment.actionType === 'mute' ? '静音' : '跳过'
    const buttons: NoticeButton[] = [
      {
        label: action,
        primary: true,
        title: `立即${action}当前片段`,
        onClick: () => {
          if (segment.actionType === 'mute') {
            this.manualMute(segment)
          } else {
            this.manualSkip(segment)
          }
        },
      },
      {
        label: '本次不处理',
        onClick: () => this.cancelSegment(segment),
      },
    ]
    this.showNotice(
      {
        kind: 'manual',
        label,
        from: segment.start,
        to: segment.end,
        title: `可手动${action}「${label}」 ${formatTime(segment.start)}–${formatTime(
          segment.end,
        )}`,
        detail: '手动模式下不会自动处理',
        buttons,
        duration: 0,
        style: this.noticeStyle(),
      },
      'manual',
      segment.uuid,
    )
  }

  private showAdvanceNotice(segment: SponsorSegment) {
    this.advanceShown.add(segment.uuid)
    if (this.options.showNotice === false) {
      return
    }
    const label = CATEGORY_LABELS[segment.category] ?? '片段'
    const auto = this.getMode(segment) === 'auto'
    const range = `${formatTime(segment.start)}–${formatTime(segment.end)}`
    const buttons: NoticeButton[] = []
    if (!auto) {
      buttons.push({
        label: '跳过',
        primary: true,
        title: '立即跳过当前片段',
        onClick: () => this.manualSkip(segment),
      })
    }
    buttons.push({
      label: '本次不跳',
      onClick: () => this.cancelSegment(segment),
    })
    this.advanceShown.add(segment.uuid)
    this.showNotice(
      {
        kind: 'advance',
        label,
        from: segment.start,
        to: segment.end,
        title: `${auto ? '即将自动跳过' : '即将开始'}「${label}」 ${range}`,
        detail: auto ? '播放进入片段后自动处理' : '手动模式下不会自动处理',
        buttons,
        duration: 0,
        style: this.noticeStyle(),
      },
      'advance',
      segment.uuid,
    )
  }

  private showOverlayNotice(segment: SponsorSegment) {
    this.overlayShown.add(segment.uuid)
    if (this.options.showNotice === false) {
      return
    }
    const label = CATEGORY_LABELS[segment.category] ?? '片段'
    this.showNotice(
      {
        kind: 'info',
        label,
        from: segment.start,
        to: segment.end,
        title: `片段「${label}」 ${formatTime(segment.start)}–${formatTime(segment.end)}`,
        detail: '仅提示模式，不会自动处理',
        duration: this.noticeDurationMs(),
        style: this.noticeStyle(),
        sound: false,
      },
      'overlay',
      segment.uuid,
    )
  }

  private showPostNotice(kind: SegmentAction, category: string, from: number, to: number) {
    if (this.options.showNotice === false) {
      return
    }
    const label = CATEGORY_LABELS[category] ?? '片段'
    const verb = kind === 'skip' ? '已跳过' : '已静音'
    const duration = this.noticeDurationMs()
    this.undoNoticeUntil = Date.now() + (duration > 0 ? duration : UNDO_WINDOW)
    this.showNotice(
      {
        kind,
        label,
        from,
        to,
        title: `${verb}「${label}」 ${formatTime(from)}–${formatTime(to)}`,
        buttons: [
          {
            label: '撤销',
            title: '撤销本次操作 (Alt+Z)',
            onClick: () => this.undoLast(),
          },
        ],
        duration,
        style: this.noticeStyle(),
        sound: this.options.noticeSound === true,
      },
      'post',
      '',
    )
  }

  private showNotice(action: NoticeAction, kind: ActiveKind, id: string) {
    this.activeNotice = { kind, id }
    this.notice.show(action).catch((error: unknown) => {
      this.log('显示提示失败', error)
    })
  }

  private hideNotice(kind?: ActiveKind) {
    if (kind && this.activeNotice?.kind !== kind) {
      return
    }
    this.activeNotice = null
    this.notice.hide()
  }

  private noticeStyle(): NoticeStyle {
    const style = this.options.noticeStyle
    return style === 'mini' || style === 'faded' || style === 'full' ? style : 'full'
  }

  private noticeDurationMs(): number {
    const seconds = Math.min(30, toNonNegativeNumber(this.options.noticeDuration, 5))
    return Math.round(seconds * 1000)
  }

  private manualSkip(segment: SponsorSegment) {
    this.hideNotice('manual')
    this.performSkip(segment, this.getCurrentTime())
  }

  private manualMute(segment: SponsorSegment) {
    this.hideNotice('manual')
    this.startMute(segment, this.getCurrentTime(), true)
  }

  private cancelSegment(segment: SponsorSegment) {
    this.cancelled.add(segment.uuid)
    this.advanceShown.delete(segment.uuid)
    this.hideNotice()
    this.log('用户取消片段', segment.uuid)
  }

  private handleSkipAt(current: number, previous: number) {
    const segment = this.findSegmentAt(current, 'skip', 'auto')
    if (!segment || !this.isNaturalEntry(segment, previous, current)) {
      return
    }
    this.performSkip(segment, current)
  }

  private isNaturalEntry(segment: SponsorSegment, previous: number, current: number) {
    if (current < segment.start) {
      return false
    }
    if (this.options.aggressive) {
      return true
    }
    if (segment.source === 'uploader' && current < UPLOADER_START_WINDOW) {
      return true
    }
    if (!Number.isFinite(previous) || previous < 0) {
      return true
    }
    // 上一次采样仍在片段起点之前, 说明是自然播放越过起点, 而不是主动 seek 进入.
    return previous < segment.start
  }

  private maybeRetryUploaderIntro(current: number) {
    const segment = this.uploaderSegment
    if (!segment || Date.now() >= this.uploaderGuardUntil || this.uploaderRetries >= 2) {
      return
    }
    if (current >= segment.end - 0.5 || current > 1) {
      return
    }
    if (!this.skipped.has(segment.uuid)) {
      return
    }
    this.uploaderRetries += 1
    this.skipped.delete(segment.uuid)
    this.log('播放器重置到片头, 重新应用 UP 主片头跳过')
  }

  private updateMute(current: number, previous: number, allowStart: boolean) {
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
      const group = this.findSegmentAt(current, 'mute')
      if (!group) {
        this.restoreMute()
        return
      }
      const merged = this.mergeMute(group, this.muteLimit(), state.manual)
      if (merged.until > state.until) {
        state.until = merged.until
        for (const id of merged.ids) {
          if (!state.ids.includes(id)) {
            state.ids.push(id)
          }
        }
      }
      return
    }

    if (!allowStart) {
      return
    }
    const segment = this.findSegmentAt(current, 'mute', 'auto')
    if (!segment || !this.isNaturalEntry(segment, previous, current)) {
      return
    }
    this.startMute(segment, current, false)
  }

  private startMute(segment: SponsorSegment, current: number, manual: boolean) {
    const video = this.boundElement as HTMLVideoElement | null
    if (!video) {
      return
    }
    this.restoreMute()
    const { ids, until } = this.mergeMute(segment, this.muteLimit(), manual)
    this.muteState = { ids, start: segment.start, until, wasMuted: video.muted, manual }
    video.muted = true
    this.lastAction = { kind: 'mute', ids, from: current, at: Date.now() }
    this.log(`静音 ${formatTime(current)} -> ${formatTime(until)}`, ids)
    this.showPostNotice('mute', segment.category, current, until)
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

  private mergeMute(first: SponsorSegment, limit: number, includeManual: boolean) {
    const ids = new Set<string>([first.uuid])
    let until = Math.min(first.end, limit)
    let changed = true
    while (changed) {
      changed = false
      for (const segment of this.segments) {
        if (segment.actionType !== 'mute' || this.cancelled.has(segment.uuid)) {
          continue
        }
        const mode = this.getMode(segment)
        if (mode !== 'auto' && !(includeManual && mode === 'manual')) {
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

  private performSkip(segment: SponsorSegment, from: number) {
    const duration = this.getDuration()
    const limit = duration > 0 ? Math.max(0, duration - 0.1) : Number.POSITIVE_INFINITY
    const { ids, target } = this.mergeSkip(segment, limit)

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
    if (segment.source === 'uploader') {
      this.uploaderGuardUntil = Date.now() + UPLOADER_GUARD_WINDOW
    }

    this.log(`跳过 ${formatTime(from)} -> ${formatTime(target)}`, ids)
    this.seekTo(target)
    this.updateMute(target, from, false)
    this.showPostNotice('skip', segment.category, from, target)
  }

  private mergeSkip(first: SponsorSegment, limit: number) {
    const ids = new Set<string>([first.uuid])
    let target = Math.min(first.end, limit)
    let changed = true
    while (changed) {
      changed = false
      for (const segment of this.segments) {
        if (segment.actionType !== 'skip' || this.cancelled.has(segment.uuid)) {
          continue
        }
        const mode = this.getMode(segment)
        if (mode !== 'auto' && mode !== 'manual') {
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
    if (!this.undoLast()) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  /** 撤销最近一次跳过或静音; 快捷键和提示卡片共用 */
  undoLast() {
    const last = this.lastAction
    if (!last) {
      return false
    }
    if (Date.now() - last.at > UNDO_WINDOW) {
      this.lastAction = null
      return false
    }

    this.lastAction = null
    this.undoNoticeUntil = 0
    this.hideNotice()
    for (const id of last.ids) {
      this.cancelled.add(id)
      this.skipped.delete(id)
    }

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

  /** 快捷键: 立即跳过当前片段, 或向前最近的片段 */
  skipCurrent() {
    if (this.disposed || !this.bvid) {
      return false
    }
    const current = this.getCurrentTime()
    const at =
      this.findSegmentAt(current, 'skip', 'auto') ?? this.findSegmentAt(current, 'skip', 'manual')
    if (at) {
      this.hideNotice('manual')
      this.performSkip(at, current)
      return true
    }
    let best: SponsorSegment | null = null
    for (const segment of this.segments) {
      if (segment.actionType !== 'skip' || this.cancelled.has(segment.uuid)) {
        continue
      }
      if (this.skipped.has(segment.uuid)) {
        continue
      }
      const mode = this.getMode(segment)
      if (mode !== 'auto' && mode !== 'manual') {
        continue
      }
      if (segment.start <= current + 0.05 || segment.start - current > SKIP_NOW_WINDOW) {
        continue
      }
      if (!best || segment.start < best.start) {
        best = segment
      }
    }
    if (!best) {
      return false
    }
    this.performSkip(best, current)
    return true
  }

  /** 快捷键: 开关静音, 不影响自动静音状态的记录 */
  toggleMute() {
    if (this.disposed) {
      return false
    }
    const video = this.boundElement as HTMLVideoElement | null
    if (!video) {
      return false
    }
    video.muted = !video.muted
    return true
  }

  private seekTo(time: number) {
    let seeked: number | null = null
    try {
      seeked = playerAgent.seek(time)
    } catch (error) {
      this.log('调用播放器跳转失败', error)
    }
    if (typeof seeked !== 'number') {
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
    const items: MarkerSegment[] = []
    for (const segment of this.segments) {
      const mode = this.getMode(segment)
      if (mode !== 'off') {
        items.push({ segment, mode })
      }
    }
    if (items.length === 0) {
      this.markers.cancel()
      return
    }
    this.markers.render(items, duration).catch((error: unknown) => {
      this.log('绘制进度条标记失败', error)
    })
  }

  private log(...args: unknown[]) {
    if (this.options.debug) {
      console.info('[sponsorSkip]', ...args)
    }
  }
}
