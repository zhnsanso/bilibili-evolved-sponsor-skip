import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const builtFile = resolve(
  process.argv[2] ?? 'registry/dist/components/video/player/sponsor-skip.js',
)
assert.ok(existsSync(builtFile), `找不到构建产物: ${builtFile}，请先运行 pnpm build`)

const options = {
  server: 'https://bsb.prts.cc',
  enabledCategories: 'sponsor,selfpromo,intro,outro',
  showNotice: true,
  aggressive: false,
  debug: false,
}

class FakeVideo extends EventTarget {
  constructor() {
    super()
    this.currentTime = 0
    this.duration = 679
    this.paused = true
  }
}

const video = new FakeVideo()
const toasts = []
let videoChangeCallback = null

const seek = time => {
  video.currentTime = time
  video.dispatchEvent(new Event('seeking'))
  queueMicrotask(() => video.dispatchEvent(new Event('seeked')))
  return time
}

const videoElement = Object.assign(() => Promise.resolve(video), { sync: () => video })

const windowTarget = new EventTarget()
const fakeWindow = {
  addEventListener: (...args) => windowTarget.addEventListener(...args),
  removeEventListener: (...args) => windowTarget.removeEventListener(...args),
  dispatchEvent: event => windowTarget.dispatchEvent(event),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: timer => clearTimeout(timer),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: timer => clearInterval(timer),
  crypto: globalThis.crypto ?? webcrypto,
}

globalThis.window = fakeWindow
globalThis.unsafeWindow = globalThis
globalThis.location = { href: 'https://www.bilibili.com/video/BV1bY4y1v7Mb' }
globalThis.componentsTags = { video: 'video' }
globalThis.coreApis = {
  componentApis: {
    define: {
      defineComponentMetadata: metadata => metadata,
      defineOptionsMetadata: metadata => metadata,
    },
    video: {
      playerAgent: {
        playerAgent: {
          query: { video: { element: videoElement } },
          seek,
          nativeApi: null,
        },
      },
    },
  },
  settings: { getComponentSettings: () => ({ options }) },
  utils: { urls: { videoUrls: [] } },
  observer: {
    videoChange: async callback => {
      videoChangeCallback = callback
      return true
    },
  },
  toast: {
    Toast: {
      info: (message, title, duration) => toasts.push({ message, title, duration }),
    },
  },
  ajax: {
    monkey: async () => [
      {
        videoID: 'BV1bY4y1v7Mb',
        segments: [
          {
            UUID: 'segment-a',
            cid: '564881041',
            category: 'sponsor',
            actionType: 'skip',
            segment: [18.913, 32.876],
          },
          {
            UUID: 'segment-a2',
            cid: '564881041',
            category: 'sponsor',
            actionType: 'skip',
            segment: [31, 36],
          },
          {
            UUID: 'segment-other-cid',
            cid: '111111',
            category: 'sponsor',
            actionType: 'skip',
            segment: [40, 45],
          },
          {
            UUID: 'segment-disabled',
            cid: '564881041',
            category: 'filler',
            actionType: 'skip',
            segment: [61, 70],
          },
          {
            UUID: 'segment-manual-seek',
            cid: '564881041',
            category: 'sponsor',
            actionType: 'skip',
            segment: [100, 110],
          },
        ],
      },
    ],
  },
}

const tempDir = mkdtempSync(join(tmpdir(), 'sponsor-skip-smoke-'))
const cjsFile = join(tempDir, 'component.cjs')
copyFileSync(builtFile, cjsFile)

let component = null
try {
  const loaded = require(cjsFile)
  component = loaded.component ?? loaded
  component.entry({ settings: { options } })
  assert.ok(videoChangeCallback, 'videoChange 未注册')

  await videoChangeCallback({ aid: '1', cid: '564881041' })
  await new Promise(resolve => setTimeout(resolve, 20))

  const tick = currentTime => {
    video.currentTime = currentTime
    video.dispatchEvent(new Event('timeupdate'))
  }

  video.paused = false
  tick(18.9)
  assert.equal(video.currentTime, 18.9, '进入片段前不应跳过')
  tick(19.02)
  assert.ok(Math.abs(video.currentTime - 36) < 1e-6, '重叠片段应合并跳到 36 秒')
  assert.equal(toasts.length, 1, '应只有一次跳过提示')
  assert.match(toasts[0].message, /已跳过「赞助」/)

  tick(36.5)
  assert.equal(toasts.length, 1, '同一片段不应重复跳过')

  seek(102)
  await Promise.resolve()
  tick(102.2)
  assert.equal(toasts.length, 1, '用户主动 seek 进片段时默认不应跳过')

  const undo = Object.assign(new Event('keydown', { cancelable: true }), {
    repeat: false,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    key: 'z',
  })
  fakeWindow.dispatchEvent(undo)
  assert.ok(Math.abs(video.currentTime - 19.02) < 1e-6, '撤销应回到跳过前的位置')
  assert.equal(toasts.length, 2, '应显示撤销提示')

  tick(19.2)
  assert.equal(toasts.length, 2, '已撤销的片段不应再次跳过')

  console.log('SMOKE_OK', JSON.stringify(toasts))
} finally {
  component?.unload()
  rmSync(tempDir, { recursive: true, force: true })
}
