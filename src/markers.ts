import { playerAgent } from '@/components/video/player-agent'
import type { SponsorSegment } from './types'

const MARKER_CLASS: Record<string, string> = {
  sponsor: 'sponsor',
  selfpromo: 'selfpromo',
  interaction: 'interaction',
  intro: 'intro',
  outro: 'outro',
  preview: 'preview',
  filler: 'filler',
  music_offtopic: 'music-offtopic',
  poi_highlight: 'poi-highlight',
  chapter: 'chapter',
}

interface MarkerHost {
  bar: HTMLElement
  previousPosition: string
  restorePosition: boolean
}

/**
 * 在播放器进度条上绘制片段位置.
 *
 * 只写百分比等计算值, 颜色和尺寸固定在 SCSS 里, 避免把样式散落在脚本中.
 */
export class SponsorMarkers {
  private session = 0
  private layer: HTMLElement | null = null
  private host: MarkerHost | null = null

  async render(segments: SponsorSegment[], duration: number, categories: Set<string>) {
    if (typeof document === 'undefined' || !(duration > 0)) {
      return
    }
    const session = ++this.session
    this.clear()

    let progress: HTMLElement | null = null
    try {
      progress = await playerAgent.query.control.progress()
    } catch {
      return
    }
    if (session !== this.session || !progress) {
      return
    }

    const bar = progress.querySelector<HTMLElement>('.bpx-player-progress-wrap') ?? progress
    if (!bar) {
      return
    }

    const visible = segments.filter(
      segment =>
        (segment.actionType === 'skip' || segment.actionType === 'mute') &&
        categories.has(segment.category) &&
        segment.end > 0 &&
        segment.start < duration,
    )
    if (visible.length === 0) {
      return
    }

    const layer = document.createElement('div')
    layer.className = 'sponsor-skip-marker-layer'
    for (const segment of visible) {
      const start = Math.max(0, Math.min(duration, segment.start))
      const end = Math.max(start, Math.min(duration, segment.end))
      const left = (start / duration) * 100
      const width = Math.max(0.2, ((end - start) / duration) * 100)

      const marker = document.createElement('span')
      const categoryClass = MARKER_CLASS[segment.category] ?? 'other'
      marker.className = [
        'sponsor-skip-marker',
        `sponsor-skip-marker--${categoryClass}`,
        segment.actionType === 'mute' ? 'sponsor-skip-marker--mute' : '',
      ]
        .filter(Boolean)
        .join(' ')
      marker.style.left = `${left}%`
      marker.style.width = `${width}%`
      layer.appendChild(marker)
    }

    // 进度条内部本来就用绝对定位放置已播放和缓冲条, 正常情况已经是 relative.
    let previousPosition = ''
    let restorePosition = false
    if (window.getComputedStyle(bar).position === 'static') {
      previousPosition = bar.style.position
      bar.style.position = 'relative'
      restorePosition = true
    }

    bar.appendChild(layer)
    this.layer = layer
    this.host = { bar, previousPosition, restorePosition }
  }

  /** 播放器重建后旧节点会脱离文档, 由调度器定期检查并重绘 */
  needsRemount() {
    return this.layer !== null && !this.layer.isConnected
  }

  clear() {
    this.layer?.remove()
    this.layer = null
    if (this.host) {
      if (this.host.restorePosition) {
        this.host.bar.style.position = this.host.previousPosition
      }
      this.host = null
    }
  }

  /** 取消进行中的绘制, 并移除已有标记 */
  cancel() {
    this.session += 1
    this.clear()
  }

  dispose() {
    this.cancel()
  }
}
