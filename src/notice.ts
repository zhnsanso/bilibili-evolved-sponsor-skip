import { Toast } from '@/core/toast'
import { NOTICE_DURATION } from './constants'
import { playNoticeSound } from './sound'
import type { NoticeStyle } from './types'
import { formatTime } from './utils'

export type NoticeKind = 'skip' | 'mute' | 'advance' | 'manual' | 'info'

export interface NoticeButton {
  label: string
  title?: string
  primary?: boolean
  onClick: () => void
}

export interface NoticeAction {
  kind: NoticeKind
  /** 本地映射后的类别名称 */
  label: string
  from: number
  to: number
  /** 覆盖默认文案 */
  title?: string
  /** 标题下方的补充说明 */
  detail?: string
  buttons?: NoticeButton[]
  /** 展示时长 (ms); 0 表示常驻, 直到调度器主动关闭 */
  duration?: number
  style?: NoticeStyle
  sound?: boolean
}

const NOTICE_VERBS: Record<NoticeKind, string> = {
  skip: '已跳过',
  mute: '已静音',
  advance: '即将开始',
  manual: '可手动处理',
  info: '片段',
}

const noticeTitle = (action: NoticeAction) => {
  if (action.title) {
    return action.title
  }
  const verb = NOTICE_VERBS[action.kind] ?? '片段'
  return `${verb}「${action.label}」 ${formatTime(action.from)}–${formatTime(action.to)}`
}

/**
 * 播放器内提示卡片.
 *
 * 卡片挂在播放器容器里而不是页面右上角, 这样网页全屏和全屏时仍然可见.
 * 如果播放器容器不存在 (例如非视频页), 回退到普通 Toast.
 */
export class SponsorNotice {
  private readonly getHost: () => Promise<HTMLElement | null>
  private session = 0
  private timer = 0
  private root: HTMLElement | null = null

  constructor(getHost: () => Promise<HTMLElement | null>) {
    this.getHost = getHost
  }

  async show(action: NoticeAction) {
    const session = ++this.session
    this.clear()

    if (action.sound) {
      playNoticeSound()
    }

    if (typeof document === 'undefined') {
      this.fallback(action)
      return
    }

    const host = await Promise.race([
      Promise.resolve()
        .then(() => this.getHost())
        .catch(() => null),
      new Promise<null>(resolve => {
        window.setTimeout(() => resolve(null), 800)
      }),
    ])
    if (session !== this.session) {
      return
    }
    if (!host?.isConnected) {
      this.fallback(action)
      return
    }

    const root = document.createElement('div')
    root.className = [
      'sponsor-skip-notice',
      `sponsor-skip-notice--${action.kind}`,
      `sponsor-skip-notice--${action.style ?? 'full'}`,
    ]
      .filter(Boolean)
      .join(' ')
    root.setAttribute('role', 'status')

    const body = document.createElement('div')
    body.className = 'sponsor-skip-notice-body'

    const text = document.createElement('span')
    text.className = 'sponsor-skip-notice-text'
    text.textContent = noticeTitle(action)
    body.appendChild(text)

    if (action.detail) {
      const detail = document.createElement('span')
      detail.className = 'sponsor-skip-notice-detail'
      detail.textContent = action.detail
      body.appendChild(detail)
    }

    root.appendChild(body)

    if (action.buttons?.length) {
      const buttons = document.createElement('div')
      buttons.className = 'sponsor-skip-notice-buttons'
      for (const button of action.buttons) {
        const element = document.createElement('button')
        element.type = 'button'
        element.className = [
          'sponsor-skip-notice-button',
          button.primary ? 'sponsor-skip-notice-button--primary' : '',
        ]
          .filter(Boolean)
          .join(' ')
        element.textContent = button.label
        if (button.title) {
          element.title = button.title
        }
        element.addEventListener('click', event => {
          event.preventDefault()
          event.stopPropagation()
          this.hide()
          button.onClick()
        })
        buttons.appendChild(element)
      }
      root.appendChild(buttons)
    }

    const duration = action.duration ?? NOTICE_DURATION
    if (duration > 0) {
      const countdown = document.createElement('span')
      countdown.className = 'sponsor-skip-notice-countdown'
      countdown.style.setProperty('--sponsor-skip-notice-duration', `${duration}ms`)
      root.appendChild(countdown)
    }

    host.appendChild(root)
    this.root = root
    if (duration > 0) {
      this.timer = window.setTimeout(() => this.hide(), duration)
    }
  }

  hide() {
    this.session += 1
    this.clear()
  }

  dispose() {
    this.hide()
  }

  private fallback(action: NoticeAction) {
    if (typeof Toast?.info !== 'function') {
      return
    }
    const hint = action.buttons?.length
      ? `（${action.buttons.map(button => button.label).join(' / ')}）`
      : ''
    const duration =
      action.duration && action.duration > 0
        ? Math.min(8000, Math.max(2000, action.duration))
        : NOTICE_DURATION
    Toast.info(`${noticeTitle(action)}${hint}`, '赞助片段跳过', duration)
  }

  private clear() {
    window.clearTimeout(this.timer)
    this.timer = 0
    this.root?.remove()
    this.root = null
  }
}
