import { Toast } from '@/core/toast'
import { NOTICE_DURATION } from './constants'
import { formatTime } from './utils'

export type NoticeKind = 'skip' | 'mute'

export interface NoticeAction {
  kind: NoticeKind
  /** 本地映射后的类别名称 */
  label: string
  from: number
  to: number
  onUndo: () => void
}

const noticeTitle = (action: NoticeAction) => {
  const verb = action.kind === 'skip' ? '已跳过' : '已静音'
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

    if (typeof document === 'undefined') {
      this.fallback(action)
      return
    }

    const host = await Promise.race([
      Promise.resolve()
        .then(() => this.getHost())
        .catch(() => null),
      new Promise<null>(resolve => {
        window.setTimeout(() => resolve(null), 1000)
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
    root.className = `sponsor-skip-notice sponsor-skip-notice--${action.kind}`
    root.setAttribute('role', 'status')

    const text = document.createElement('span')
    text.className = 'sponsor-skip-notice-text'
    text.textContent = noticeTitle(action)

    const undo = document.createElement('button')
    undo.type = 'button'
    undo.className = 'sponsor-skip-notice-undo'
    undo.textContent = '撤销'
    undo.title = '撤销本次操作 (Alt+Z)'
    undo.addEventListener('click', event => {
      event.preventDefault()
      event.stopPropagation()
      this.hide()
      action.onUndo()
    })

    const countdown = document.createElement('span')
    countdown.className = 'sponsor-skip-notice-countdown'
    countdown.style.setProperty('--sponsor-skip-notice-duration', `${NOTICE_DURATION}ms`)

    root.append(text, undo, countdown)
    host.appendChild(root)
    this.root = root
    this.timer = window.setTimeout(() => this.hide(), NOTICE_DURATION)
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
    Toast.info(`${noticeTitle(action)}，按 Alt+Z 撤销`, '赞助片段跳过', NOTICE_DURATION)
  }

  private clear() {
    window.clearTimeout(this.timer)
    this.timer = 0
    this.root?.remove()
    this.root = null
  }
}
