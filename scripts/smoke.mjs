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

const defaults = {
  server: 'https://bsb.prts.cc',
  servers: 'https://primary.test\nhttps://mirror.test',
  enabledCategories: 'sponsor,selfpromo,intro,outro',
  categoryModes: '',
  showNotice: true,
  advanceNoticeSeconds: 0,
  noticeDuration: 5,
  noticeStyle: 'full',
  noticeSound: false,
  aggressive: false,
  muteSegments: true,
  minSkipDuration: 0,
  minMuteDuration: 0,
  uploaderIntroRules: '',
  showProgressMarkers: true,
  debug: false,
}
const options = { ...defaults }

const mutedToasts = []
const monkeyUrls = []
let videoChangeCallback = null
let currentBvid = 'BV1aa411c7aa'
let gmHandler = () => ({ status: 200, data: [] })
const gmUrls = []
const fetchUrls = []

const fetchRequest = async (url, init) => {
  fetchUrls.push(url)
  const result = gmHandler(url)
  if (result.error) {
    throw new Error(result.error)
  }
  return {
    status: result.status,
    text: async () => JSON.stringify(result.data),
  }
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
  fetch: fetchRequest,
}

const gmRequest = details => {
  gmUrls.push(details.url)
  let aborted = false
  const timer = setTimeout(() => {
    if (aborted) {
      return
    }
    try {
      const result = gmHandler(details.url)
      if (result.status >= 200 && result.status < 300) {
        details.onload({ status: result.status, response: JSON.stringify(result.data) })
      } else if (result.status === 404) {
        details.onload({ status: 404, response: '' })
      } else {
        details.onload({ status: result.status, response: '' })
      }
    } catch (error) {
      details.onerror(error)
    }
  }, 5)
  return {
    abort() {
      aborted = true
      clearTimeout(timer)
    },
  }
}
fakeWindow.GM_xmlhttpRequest = gmRequest

globalThis.window = fakeWindow
globalThis.unsafeWindow = globalThis
globalThis.location = { href: 'https://www.bilibili.com/video/BV1aa411c7aa' }
globalThis.__INITIAL_STATE__ = {}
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
      info: (message, title, duration) => mutedToasts.push({ message, title, duration }),
    },
  },
  ajax: {
    monkey: async ({ url }) => {
      monkeyUrls.push(url)
      return [
        {
          videoID: 'BV1bY4y1v7Mb',
          segments: [
            {
              UUID: 'monkey-segment',
              cid: '564881041',
              category: 'sponsor',
              actionType: 'skip',
              segment: [18.913, 32.876],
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

const flush = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms))

const tempDir = mkdtempSync(join(tmpdir(), 'sponsor-skip-smoke-'))
const cjsFile = join(tempDir, 'component.cjs')
copyFileSync(builtFile, cjsFile)

let component = null
let skipperStarted = false

const startSkipper = () => {
  component.entry({ settings: { options } })
  skipperStarted = true
}

const stopSkipper = () => {
  if (skipperStarted) {
    component.unload()
    skipperStarted = false
  }
}

const applyScenario = scenario => {
  stopSkipper()
  Object.assign(options, defaults, scenario.options ?? {})
  currentBvid = scenario.bvid
  gmHandler = scenario.handler
  gmUrls.length = 0
  monkeyUrls.length = 0
  fetchUrls.length = 0
  mutedToasts.length = 0
  fakeWindow.fetch = scenario.noFetch ? undefined : fetchRequest
  video.currentTime = 0
  video.duration = scenario.duration ?? 679
  video.paused = false
  video.muted = false
  globalThis.__INITIAL_STATE__ = scenario.state ?? {}
  globalThis.location.href = `https://www.bilibili.com/video/${currentBvid}`
  startSkipper()
}

const openVideo = async (cid = '564881041', wait = 40) => {
  await videoChangeCallback({ cid })
  await flush(wait)
}

const tick = time => {
  video.currentTime = time
  video.dispatchEvent(new Event('timeupdate'))
}

const dispatchMetadata = async () => {
  video.dispatchEvent(new Event('loadedmetadata'))
  await flush(20)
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

const lastToast = () => mutedToasts[mutedToasts.length - 1]?.message ?? ''
const toastCount = () => mutedToasts.length

const segment = (UUID, category, actionType, start, end, cid = '564881041') => ({
  UUID,
  cid,
  category,
  actionType,
  segment: [start, end],
})
const group = (videoID, segments) => [{ videoID, segments }]

let keymapActions = {}
let keymapPresets = {}

try {
  const loaded = require(cjsFile)
  component = loaded.component ?? loaded

  component.plugin.setup({
    addData: (name, callback) => {
      if (name === 'keymap.actions') {
        callback(keymapActions)
      } else if (name === 'keymap.presets') {
        callback(keymapPresets)
      }
    },
  })
  assert.deepEqual(Object.keys(keymapActions).sort(), [
    'sponsorSkipCurrent',
    'sponsorSkipToggleMute',
    'sponsorSkipUndo',
  ])
  assert.equal(keymapPresets.sponsorSkipUndo, 'alt z')
  assert.equal(keymapPresets.sponsorSkipCurrent, 'alt s')
  assert.equal(keymapPresets.sponsorSkipToggleMute, 'alt m')

  // 1. 主服务器 5xx 时切换到镜像, 并验证自动跳过/重叠合并/撤销/静音.
  applyScenario({
    bvid: 'BV1aa411c7aa',
    handler: url =>
      url.startsWith('https://primary.test')
        ? { status: 503, data: null }
        : {
            status: 200,
            data: group(currentBvid, [
              segment('segment-a', 'sponsor', 'skip', 18.913, 32.876),
              segment('segment-a2', 'sponsor', 'skip', 31, 36),
              segment('segment-other-cid', 'sponsor', 'skip', 40, 45, '111111'),
              segment('segment-disabled', 'filler', 'skip', 61, 70),
              segment('segment-manual-seek', 'sponsor', 'skip', 100, 110),
              segment('mute-a', 'sponsor', 'mute', 50, 55),
              segment('mute-b', 'sponsor', 'mute', 54, 60),
              segment('mute-manual', 'sponsor', 'mute', 70, 80),
              segment('mute-undo', 'sponsor', 'mute', 90, 100),
            ]),
          },
  })
  await openVideo()
  assert.equal(fetchUrls.length, 2, '主服务器失败后应请求镜像')
  assert.equal(gmUrls.length, 0, 'fetch 可用时不应使用油猴请求')
  assert.ok(fetchUrls[0].startsWith('https://primary.test/api/skipSegments/'))
  assert.ok(fetchUrls[1].startsWith('https://mirror.test/api/skipSegments/'))
  const expectedPrefix = await prefixOf(currentBvid)
  assert.ok(fetchUrls[0].endsWith(`/api/skipSegments/${expectedPrefix}`))

  tick(18.9)
  assert.equal(video.currentTime, 18.9, '进入片段前不应跳过')
  tick(19.02)
  assert.ok(Math.abs(video.currentTime - 36) < 1e-6, '重叠片段应合并跳到 36 秒')
  assert.equal(toastCount(), 1, '应只有一次跳过提示')
  assert.match(lastToast(), /已跳过「赞助」/)

  tick(36.5)
  assert.equal(toastCount(), 1, '同一片段不应重复跳过')

  seek(102)
  await Promise.resolve()
  tick(102.2)
  assert.equal(toastCount(), 1, '用户主动 seek 进片段时默认不应跳过')

  pressUndo()
  assert.ok(Math.abs(video.currentTime - 19.02) < 1e-6, '撤销应回到跳过前的位置')
  assert.equal(toastCount(), 2, '应显示撤销提示')

  tick(19.2)
  assert.equal(toastCount(), 2, '已撤销的片段不应再次跳过')

  await flush(1600)

  tick(49.9)
  tick(50.1)
  assert.equal(video.muted, true, '自然进入 mute 片段应静音')
  assert.match(lastToast(), /已静音「赞助」/)

  tick(55.1)
  assert.equal(video.muted, true, '重叠的 mute 片段应保持静音')
  tick(60.1)
  assert.equal(video.muted, false, '离开 mute 片段应恢复声音')

  tick(69.9)
  tick(70.1)
  assert.equal(video.muted, true, '进入第二个 mute 片段应静音')
  const muteToastCount = toastCount()

  video.muted = false
  video.dispatchEvent(new Event('volumechange'))
  tick(70.2)
  assert.equal(video.muted, false, '手动取消静音后不应再次静音')
  assert.equal(toastCount(), muteToastCount, '手动取消静音不应产生提示')

  tick(89.9)
  tick(90.1)
  assert.equal(video.muted, true, '进入第三个 mute 片段应静音')
  pressUndo()
  assert.equal(video.muted, false, '撤销静音应恢复声音')
  tick(90.2)
  assert.equal(video.muted, false, '已撤销的静音片段不应再次生效')

  // 2. 主服务器 404 表示权威空结果, 不再请求镜像.
  applyScenario({
    bvid: 'BV1bb411c7bb',
    noFetch: true,
    handler: url =>
      url.startsWith('https://empty.test')
        ? { status: 404, data: null }
        : {
            status: 200,
            data: group(currentBvid, [segment('mirror-only', 'sponsor', 'skip', 5, 10)]),
          },
    options: { servers: 'https://empty.test\nhttps://mirror2.test' },
  })
  await openVideo()
  assert.equal(fetchUrls.length, 0, '缺少页面 fetch 时应使用油猴请求')
  assert.equal(gmUrls.length, 1, '404 后不应继续询问镜像')
  assert.ok(gmUrls[0].startsWith('https://empty.test/api/skipSegments/'))
  tick(5.1)
  assert.equal(video.currentTime, 5.1, '404 结果不应产生片段')

  // 3. 手动模式: 先提示, 快捷键再执行; 随后验证 overlay / off / auto.
  applyScenario({
    bvid: 'BV1cc411c7cc',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [segment('manual-segment', 'sponsor', 'skip', 10, 20)]),
      }),
    options: {
      servers: 'https://manual.test',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:manual',
    },
  })
  await openVideo()
  tick(9.9)
  tick(10.1)
  assert.ok(Math.abs(video.currentTime - 10.1) < 1e-6, '手动模式不应自动跳过')
  assert.match(lastToast(), /可手动跳过「赞助」/)
  assert.match(lastToast(), /跳过 \/ 本次不处理/, '提示应说明可用操作')

  assert.equal(keymapActions.sponsorSkipCurrent.run({}), true, '快捷键应立即跳过当前手动片段')
  assert.ok(Math.abs(video.currentTime - 20) < 1e-6, '跳过目标应为片段结尾')
  assert.match(lastToast(), /已跳过「赞助」/)

  assert.equal(keymapActions.sponsorSkipUndo.run({}), true, '快捷键应能撤销刚完成的跳过')
  assert.ok(Math.abs(video.currentTime - 10.1) < 1e-6, '撤销后应回到手动跳过前的位置')

  applyScenario({
    bvid: 'BV1dd411c7dd',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [segment('overlay-segment', 'sponsor', 'skip', 10, 20)]),
      }),
    options: {
      servers: 'https://overlay.test',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:overlay',
    },
  })
  await openVideo()
  tick(10.1)
  assert.ok(Math.abs(video.currentTime - 10.1) < 1e-6, '仅提示模式不应自动跳过')
  assert.match(lastToast(), /片段「赞助」/)

  applyScenario({
    bvid: 'BV1ee411c7ee',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [segment('off-segment', 'sponsor', 'skip', 10, 20)]),
      }),
    options: {
      servers: 'https://off.test',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:off',
    },
  })
  await openVideo()
  tick(10.1)
  assert.equal(video.currentTime, 10.1, '关闭的类别不应跳过')
  assert.equal(toastCount(), 0, '关闭的类别不应提示')

  applyScenario({
    bvid: 'BV1ff411c7ff',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [segment('auto-segment', 'sponsor', 'skip', 10, 20)]),
      }),
    options: {
      servers: 'https://auto.test',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:auto',
    },
  })
  await openVideo()
  tick(10.1)
  assert.ok(Math.abs(video.currentTime - 20) < 1e-6, '自动模式应跳过')

  // 4. 最短时长: 过短片段忽略, 相邻短片段合并跨度达标后保留.
  applyScenario({
    bvid: 'BV1gg411c7gg',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [
          segment('too-short', 'sponsor', 'skip', 10, 10.5),
          segment('adjacent-a', 'sponsor', 'skip', 30, 31),
          segment('adjacent-b', 'sponsor', 'skip', 31, 32),
          segment('long-enough', 'sponsor', 'skip', 40, 45),
          segment('short-mute', 'sponsor', 'mute', 50, 50.5),
          segment('long-mute', 'sponsor', 'mute', 60, 62),
        ]),
      }),
    options: {
      servers: 'https://duration.test',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:auto',
      minSkipDuration: 2,
      minMuteDuration: 2,
    },
  })
  await openVideo()
  tick(10.1)
  assert.equal(video.currentTime, 10.1, '低于最短时长的片段应忽略')
  tick(30.1)
  assert.ok(Math.abs(video.currentTime - 32) < 1e-6, '相邻短片段合并后应保留并跳过')
  await flush(1600)
  tick(40.1)
  assert.ok(Math.abs(video.currentTime - 45) < 1e-6, '足够长的片段应跳过')
  await flush(1600)
  tick(50.1)
  assert.equal(video.muted, false, '低于最短时长的 mute 片段应忽略')
  tick(60.1)
  assert.equal(video.muted, true, '足够长的 mute 片段应静音')
  tick(62.1)
  assert.equal(video.muted, false, '离开 mute 片段应恢复声音')

  // 5. 提前提示: 默认关闭, 开启后每个片段只提示一次.
  applyScenario({
    bvid: 'BV1hh411c7hh',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [segment('advance-segment', 'sponsor', 'skip', 10, 20)]),
      }),
    options: {
      servers: 'https://advance.test',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:auto',
      advanceNoticeSeconds: 2,
    },
  })
  await openVideo()
  tick(8.9)
  assert.match(lastToast(), /即将自动跳过/)
  const advanceCount = toastCount()
  tick(9.2)
  assert.equal(toastCount(), advanceCount, '同一次提前提示不应重复显示')
  assert.equal(video.currentTime, 9.2, '提前提示不应改变播放位置')
  tick(10.1)
  assert.ok(Math.abs(video.currentTime - 20) < 1e-6, '提示后进入片段应自动跳过')

  // 6. UP 主片头规则: 只在 BVID 匹配的页面状态上生效.
  applyScenario({
    bvid: 'BV1ii411c7ii',
    handler: () => ({ status: 404, data: null }),
    options: {
      servers: 'https://uploader.test',
      uploaderIntroRules: '123456=5',
    },
    state: {
      videoData: { bvid: 'BV1ii411c7ii', owner: { mid: 123456 } },
    },
  })
  await openVideo()
  await dispatchMetadata()
  tick(0.1)
  assert.ok(Math.abs(video.currentTime - 5) < 1e-6, 'UP 主片头应跳到规则秒数')
  assert.match(lastToast(), /已跳过「片头」 0:00–0:05/)

  applyScenario({
    bvid: 'BV1jj411c7jj',
    handler: () => ({ status: 404, data: null }),
    options: {
      servers: 'https://stale.test',
      uploaderIntroRules: '123456=5',
    },
    state: {
      videoData: { bvid: 'BV1ii411c7ii', owner: { mid: 123456 } },
    },
  })
  await openVideo()
  await dispatchMetadata()
  tick(0.1)
  assert.equal(video.currentTime, 0.1, '页面状态属于上一个视频时不应应用片头规则')

  // 7. 旧版自定义 server 在 servers 保持默认值时继续生效.
  options.server = 'https://legacy.test'
  applyScenario({
    bvid: 'BV1kk411c7kk',
    handler: () =>
      ({
        status: 200,
        data: group(currentBvid, [segment('legacy-segment', 'sponsor', 'skip', 5, 10)]),
      }),
    options: {
      server: 'https://legacy.test',
      servers: 'https://bsb.prts.cc\nhttps://bsb.mugendaimewtype.com',
      enabledCategories: 'sponsor',
      categoryModes: 'sponsor:auto',
    },
  })
  await openVideo()
  assert.equal(fetchUrls.length, 1, '旧版自定义服务器不应附带默认镜像')
  assert.ok(fetchUrls[0].startsWith('https://legacy.test/api/skipSegments/'))
  tick(5.1)
  assert.ok(Math.abs(video.currentTime - 10) < 1e-6, '旧版服务器上的片段应生效')

  // 8. 没有 GM_xmlhttpRequest 时退回 monkey.
  delete fakeWindow.GM_xmlhttpRequest
  applyScenario({
    bvid: 'BV1bY4y1v7Mb',
    noFetch: true,
    handler: () => ({ status: 404, data: null }),
    options: { servers: 'https://monkey.test' },
  })
  await openVideo()
  assert.equal(monkeyUrls.length, 1, '缺少 GM_xmlhttpRequest 时应使用 monkey')
  assert.ok(monkeyUrls[0].startsWith('https://monkey.test/api/skipSegments/'))
  tick(19.02)
  assert.ok(Math.abs(video.currentTime - 32.876) < 1e-6, 'monkey 返回的片段应生效')
  fakeWindow.GM_xmlhttpRequest = gmRequest

  console.log('SMOKE_OK', JSON.stringify({ toasts: mutedToasts, gmUrls, monkeyUrls }))
} finally {
  stopSkipper()
  rmSync(tempDir, { recursive: true, force: true })
}
