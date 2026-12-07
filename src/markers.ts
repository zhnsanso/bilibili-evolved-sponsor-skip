import { playerAgent } from '@/components/video/player-agent'
import { CATEGORY_LABELS, MODE_LABELS } from './constants'
import type { CategoryMode, SponsorSegment } from './types'
import { formatTime } from './utils'

const MARKER_CLASS: Record<string, string> = {
  sponsor: 'sponsor',
  selfpromo: 'selfpromo',
  interaction: 'interaction',
  intro: 'intro',
  outro: 'outro',
  preview: 'preview',
  filler: 'filler',
  music_offtopic: 'music-offtopic',
  padding: 'padding',
  jumpscare: 'jumpscare',
  poi_highlight: 'poi-highlight',
  chapter: 'chapter',
}

export interface MarkerSegment {
  segment: SponsorSegment
  mode: CategoryMode
}

interface MarkerEntry {
  segment: SponsorSegment
  element: HTMLElement
  mode: CategoryMode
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
 * 悬浮提示由进度条上的 pointermove 计算, 标记本身不拦截拖动.
 */
export class SponsorMarkers {
  private session = 0
  private layer: HTMLElement | null = null
  private tooltip: HTMLElement | null = null
  private host: MarkerHost | null = null
  private entries: MarkerEntry[] = []
  private duration = 0

  async render(items: MarkerSegment[], duration: number) {
    if (typeof document === 'undefined' || !(duration > 0)) {
      return
    }
    const session = ++this.session
    this.clear()

    const visible = items.filter(
      item =>
        (item.segment.actionType === 'skip' || item.segment.actionType === 'mute') &&
        item.mode !== 'off' &&
        item.segment.end > 0 &&
        item.segment.start < duration,
    )
    if (visible.length === 0) {
      return
    }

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

    const layer = document.createElement('div')
    layer.className = 'sponsor-skip-marker-layer'
    const entries: MarkerEntry[] = []
    for (const item of visible) {
      const { segment, mode } = item
      const start = Math.max(0, Math.min(duration, segment.start))
      const end = Math.max(start, Math.min(duration, segment.end))
      const left = (start / duration) * 100
      const width = Math.max(0.2, ((end - start) / duration) * 100)

      const marker = document.createElement('span')
      const categoryClass = MARKER_CLASS[segment.category] ?? 'other'
      marker.className = [
        'sponsor-skip-marker',
        `sponsor-skip-marker--${categoryClass}`,
        `sponsor-skip-marker--mode-${mode}`,
        segment.actionType === 'mute' ? 'sponsor-skip-marker--mute' : '',
      ]
        .filter(Boolean)
        .join(' ')
      marker.style.left = `${left}%`
      marker.style.width = `${width}%`
      layer.appendChild(marker)
      entries.push({ segment, element: marker, mode })
    }

    // 进度条内部本来就用绝对定位放置已播放和缓冲条, 正常情况已经是 relative.
    let previousPosition = ''
    let restorePosition = false
    if (window.getComputedStyle(bar).position === 'static') {
      previousPosition = bar.style.position
      bar.style.position = 'relative'
      restorePosition = true
    }

    const tooltip = document.createElement('div')
    tooltip.className = 'sponsor-skip-marker-tooltip'
    tooltip.setAttribute('role', 'tooltip')

    bar.appendChild(layer)
    bar.appendChild(tooltip)
    bar.addEventListener('pointermove', this.onPointerMove)
    bar.addEventListener('pointerleave', this.onPointerLeave)

    this.layer = layer
    this.tooltip = tooltip
    this.host = { bar, previousPosition, restorePosition }
    this.entries = entries
    this.duration = duration
  }

  private onPointerMove = (event: PointerEvent) => {
    const { host } = this
    const { tooltip } = this
    if (!host || !tooltip || !(this.duration > 0)) {
      return
    }
    const rect = host.bar.getBoundingClientRect()
    if (!(rect.width > 0)) {
      return
    }
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    const time = ratio * this.duration
    const entry = this.entries.find(item => time >= item.segment.start && time < item.segment.end)
    if (!entry) {
      tooltip.classList.remove('sponsor-skip-marker-tooltip--visible')
      return
    }
    const { segment } = entry
    const label = CATEGORY_LABELS[segment.category] ?? '片段'
    const action = segment.actionType === 'mute' ? '静音' : '跳过'
    const mode = segment.source === 'uploader' ? 'UP 主片头' : MODE_LABELS[entry.mode] ?? entry.mode
    tooltip.textContent = `${label} · ${action} · ${formatTime(segment.start)}–${formatTime(
      segment.end,
    )} · ${mode}`
    tooltip.style.left = `${ratio * 100}%`
    tooltip.classList.add('sponsor-skip-marker-tooltip--visible')
  }

  private onPointerLeave = () => {
    this.tooltip?.classList.remove('sponsor-skip-marker-tooltip--visible')
  }

  /** 根据当前播放位置高亮所在片段 */
  setActive(current: number) {
    if (this.entries.length === 0) {
      return
    }
    for (const entry of this.entries) {
      const active = current >= entry.segment.start && current < entry.segment.end
      entry.element.classList.toggle('sponsor-skip-marker--active', active)
    }
  }

  /** 播放器重建后旧节点会脱离文档, 由调度器定期检查并重绘 */
  needsRemount() {
    return this.layer !== null && !this.layer.isConnected
  }

  clear() {
    const { host } = this
    if (host) {
      host.bar.removeEventListener('pointermove', this.onPointerMove)
      host.bar.removeEventListener('pointerleave', this.onPointerLeave)
      if (host.restorePosition) {
        host.bar.style.position = host.previousPosition
      }
    }
    this.layer?.remove()
    this.tooltip?.remove()
    this.layer = null
    this.tooltip = null
    this.host = null
    this.entries = []
    this.duration = 0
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
