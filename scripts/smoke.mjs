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
  muteSegments: true,
  showProgressMarkers: true,
  debug: false,
}

class FakeVideo extends EventTarget {
  constructor() {
    super()
    this.currentTime = 0
    this.duration = 679
    this.paused = true
    this.muted = false
    this.volume = 1
  }
}

const video = new FakeVideo()
const toasts = []
const requestedUrls = []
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
    monkey: async ({ url }) => {
      requestedUrls.push(url)
      return [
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
            {
              UUID: 'mute-a',
              cid: '564881041',
              category: 'sponsor',
              actionType: 'mute',
              segment: [50, 55],
            },
            {
              UUID: 'mute-b',
              cid: '564881041',
              category: 'sponsor',
              actionType: 'mute',
              segment: [54, 60],
            },
            {
              UUID: 'mute-manual',
              cid: '564881041',
              category: 'sponsor',
              actionType: 'mute',
              segment: [70, 80],
            },
            {
              UUID: 'mute-undo',
              cid: '564881041',
              category: 'sponsor',
              actionType: 'mute',
              segment: [90, 100],
            },
          ],
        },
      ]
    },
  },
}

const prefixOf = async bvid => {
  const digest = await (globalThis.crypto ?? webcrypto).subtle.digest(
    'SHA-256',
    new TextEncoder().encode(bvid),
  )
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 4)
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

  await videoChangeCallback({ aid: '637828183', cid: '564881041' })
  await new Promise(resolve => setTimeout(resolve, 20))

  const expectedPrefix = await prefixOf('BV1bY4y1v7Mb')
  assert.ok(
    requestedUrls[0]?.endsWith(`/api/skipSegments/${expectedPrefix}`),
    `aid 应转换为 BV1bY4y1v7Mb 后请求, 实际: ${requestedUrls[0]}`,
  )

  const tick = currentTime => {
    video.currentTime = currentTime
    video.dispatchEvent(new Event('timeupdate'))
  }
  const pressUndo = () => {
    const undo = Object.assign(new Event('keydown', { cancelable: true }), {
      repeat: false,
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      key: 'z',
    })
    fakeWindow.dispatchEvent(undo)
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

  pressUndo()
  assert.ok(Math.abs(video.currentTime - 19.02) < 1e-6, '撤销应回到跳过前的位置')
  assert.equal(toasts.length, 2, '应显示撤销提示')

  tick(19.2)
  assert.equal(toasts.length, 2, '已撤销的片段不应再次跳过')

  // 跳过后的 1.5 秒保护窗口结束, 再测试自然播放进入静音片段.
  await new Promise(resolve => setTimeout(resolve, 1600))

  tick(49.9)
  tick(50.1)
  assert.equal(video.muted, true, '自然进入 mute 片段应静音')
  assert.equal(toasts.length, 3, '应显示静音提示')
  assert.match(toasts[2].message, /已静音「赞助」/)

  tick(55.1)
  assert.equal(video.muted, true, '重叠的 mute 片段应保持静音')
  tick(60.1)
  assert.equal(video.muted, false, '离开 mute 片段应恢复声音')

  tick(69.9)
  tick(70.1)
  assert.equal(video.muted, true, '进入第二个 mute 片段应静音')
  assert.equal(toasts.length, 4, '应显示第二次静音提示')

  // 用户手动打开声音后, 本次播放不再静音该片段.
  video.muted = false
  video.dispatchEvent(new Event('volumechange'))
  tick(70.2)
  assert.equal(video.muted, false, '手动取消静音后不应再次静音')
  assert.equal(toasts.length, 4, '手动取消静音不应产生提示')

  tick(89.9)
  tick(90.1)
  assert.equal(video.muted, true, '进入第三个 mute 片段应静音')
  assert.equal(toasts.length, 5, '应显示第三次静音提示')

  pressUndo()
  assert.equal(video.muted, false, '撤销静音应恢复声音')
  assert.equal(toasts.length, 6, '应显示撤销静音提示')
  tick(90.2)
  assert.equal(video.muted, false, '已撤销的静音片段不应再次生效')
  assert.equal(toasts.length, 6, '已撤销的静音片段不应重复提示')

  // 模拟番剧页: URL 中没有 BVID, aid 只存在于页面状态里.
  globalThis.location.href = 'https://www.bilibili.com/bangumi/play/ep123456'
  globalThis.__INITIAL_STATE__ = { epInfo: { aid: 170001, cid: 987654 } }
  await videoChangeCallback({})
  await new Promise(resolve => setTimeout(resolve, 20))
  const bangumiPrefix = await prefixOf('BV17x411w7KC')
  assert.ok(
    requestedUrls[requestedUrls.length - 1]?.endsWith(`/api/skipSegments/${bangumiPrefix}`),
    `番剧页应使用 epInfo.aid 转换 BVID, 实际: ${requestedUrls[requestedUrls.length - 1]}`,
  )

  console.log('SMOKE_OK', JSON.stringify({ toasts, requestedUrls }))
} finally {
  component?.unload()
  rmSync(tempDir, { recursive: true, force: true })
}
