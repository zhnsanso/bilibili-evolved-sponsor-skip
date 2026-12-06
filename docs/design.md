# 技术构想

## 1. 背景

B 站视频中经常出现赞助、软广、片头片尾、三连提示等片段。BilibiliSponsorBlock/plugin 通过浏览器扩展的 background 请求、React 设置页和 content script 实现了自动跳过，但它的架构无法直接运行在 Bilibili-Evolved（下称 BE）的组件沙箱中，且采用 GPL-3.0 许可。

本项目从头实现一个 BE 组件，使用与 SponsorBlock 兼容的公开 API，只保留自用所需的核心能力；源码保持 BE 规范，未来可以整理成 PR。

## 2. 目标与边界

### 2.1 目标

- 普通视频页按 BVID 获取社区标注片段，自动跳过启用的类别。
- 通过功能库「链接添加」安装，公开仓库负责分发与自动更新。
- 首版即可日常使用，后续可逐步补齐静音、完整视频标签、番剧；多 P 已按 cid 过滤。
- 源码从第一天起按 BE 组件目录、元数据、生命周期和代码风格组织，避免未来 PR 时大规模返工。
- 保持 MIT 许可，不复制 GPL-3.0 项目的代码、样式和图标。

### 2.2 非目标

- 不破解大会员、付费内容，不绕过地区限制、验证码、频率限制或账号封禁。
- 不实现直播、移动端 H5 或 App 端功能。
- 不移植原扩展的 background、options page、popup、React UI 和多语言框架。
- 首版不做片段提交、投票、贡献统计、章节、OTA、镜像自动切换。
- 不把 BE 核心代码打包进组件产物。

## 3. 关键约束

| 约束 | 说明 |
| --- | --- |
| 运行时 | 组件由 BE 以单文件 UMD bundle 加载，运行在页面上下文；跨域请求依赖油猴 API。 |
| 请求 | BE 的 `@connect` 已包含 `*`，`GM_xmlhttpRequest` 可访问任意 HTTPS 服务器；不要改用裸 `fetch` 依赖 CORS。 |
| 播放器 | 使用 BE 的 `playerAgent`，它已处理 `bwp-video`、bpx 播放器和进度条选择器。 |
| 生命周期 | `reload` / `unload` 必须成对；清理监听器、定时器、DOM 标记、静音状态和未完成请求。 |
| 许可 | 本项目 MIT；BilibiliSponsorBlock/plugin 为 GPL-3.0，不能复制其实现。 |
| PR | 未来 PR 只能带源码和 `index.md`，不能带 `registry/dist`、`doc/features` 或构建产物。 |
| 功能范围 | 不涉及会员、付费、地区、风控；符合 BE 的「功能范围与限制」。 |

## 4. 总体架构

```text
功能库链接安装
      │
      ▼
BE 组件 sponsorSkip
      │
      ├── url / videoChange ──► 解析 BVID
      │
      ├── api.ts ──► SHA-256(BVID) 前 4 位 ──► GET {server}/api/skipSegments/{prefix}
      │                                      │
      │                                      └── 过滤 videoID / cid / category / actionType
      │
      ├── scheduler.ts ◄── video 事件（timeupdate / seeking / play / pause ...）
      │        │
      │        ├── 命中 skip 片段 ──► playerAgent.seek(end) + 提示 + 撤销状态
      │        ├── 命中 mute 片段 ──► 静音 / 恢复（后续）
      │        └── full / poi ──────► 仅展示（后续）
      │
      └── ui.ts ──► 进度条标记、控制栏按钮（M3 后续）
```

核心原则：**取数据与播放决策分离**。API 层只负责返回经过校验的片段数组；调度层只做纯计算和播放器动作；UI 层只读状态，不反向决定是否跳过。

## 5. 数据协议

### 5.1 服务器

- 默认服务器：`https://bsb.prts.cc`（BilibiliSponsorBlock 使用的服务端）。
- 可配置为兼容 SponsorBlock API 的自建服务器或其他镜像；首版只支持一个地址，不做自动切换。
- 健康检查：`GET {server}/api/ready`（仅调试时使用）。
- 公开组件应允许用户修改服务器；README 说明数据来自第三方，不保证可用性。

### 5.2 查询

```text
prefix = hex(SHA-256(bvid)).slice(0, 4)
GET {server}/api/skipSegments/{prefix}
```

- 只发送 4 位十六进制前缀，不发送完整 BVID；服务端只能看到前缀、IP 和 UA。
- 前缀只有 16 位，响应中可能包含其他视频；客户端必须用 `videoID === bvid` 精确匹配。
- 404 表示没有片段；200 返回数组；5xx/超时视为失败，不弹错误提示（调试模式除外）。

### 5.3 响应结构

只依赖以下字段，其余字段忽略：

```ts
type ActionType = 'skip' | 'mute' | 'full' | 'poi'

interface SponsorSegment {
  UUID: string
  segment: [number, number]
  category: string
  actionType: ActionType
  /** 服务端记录的分 P cid, 旧数据可能缺失 */
  cid?: string
  locked: 0 | 1
  votes: number
  videoDuration: number
  description?: string
}

interface SegmentGroup {
  videoID: string
  segments: SponsorSegment[]
}
```

校验规则：

- 顶层必须是数组；`segments` 必须是数组。
- `start` / `end` 必须是有限数字，`0 <= start < end`。
- `end` 超过视频时长时截断到 `video.duration`；`start` 超过时长时忽略。
- `cid` 存在时只保留当前分 P 的片段；缺失 `cid` 的旧数据继续按 BVID 使用。
- 未知 `category` / `actionType` 忽略，避免服务端新增字段导致崩溃；缺失 `actionType` 按 `skip` 处理。
- `UUID` 只用于去重和撤销状态，不参与展示拼接。

### 5.4 请求实现

优先使用 BE 的 `monkey`（内部为 `GM_xmlhttpRequest`），避免在组件里重复实现请求层：

```ts
import { monkey } from '@/core/ajax'

const loadSegments = async (url: string): Promise<unknown> =>
  monkey({
    url,
    responseType: 'json',
    timeout: 6000,
  })
```

- `monkey` 不暴露 HTTP 状态码；404、5xx 的响应体通常不是数组，统一按「无片段」处理。
- `monkey` 没有处理 `ontimeout`，超时后 Promise 可能永远挂起；组件额外用计时器兜底，保证重试和并发合并能结束。
- 网络错误会 reject：最多重试一次，然后进入 30 秒失败冷却，不弹错误提示。
- 不发送自定义 UA、Cookie 或账号信息。
- 组件卸载时用 `generation` 令牌丢弃迟到响应；如果后续需要区分状态码做诊断，再增加一个仅调试用的 `GM_xmlhttpRequest` 包装，不进入主路径。

### 5.5 缓存

- 内存 `Map<server|prefix, { expiresAt: number; groups: SegmentGroup[] }>`。
- 非空数组缓存 6 小时；空数组、非数组/404 缓存 10 分钟；网络错误不缓存。
- 最多保留 100 个前缀，超出按最近最少使用淘汰。
- 同一前缀的并发请求合并为一个 Promise。
- 缓存键包含服务器地址，修改服务器后不会命中旧服务器的缓存。

## 6. 视频识别

### 6.1 BVID

- 普通视频：从 `location.href` 解析 `BV1[0-9A-Za-z]{9}`；`av` 页面首版不支持，后续用公开算法或 `VideoInfo` 解析。
- `videoChange` 回调提供 `{ aid, cid }`，用于感知换 P / 换视频；BVID 仍优先从 URL 获取，避免额外的 `view` 请求。
- 当前分 P 的 `cid` 用于过滤服务端片段；旧数据缺少 `cid` 时回退为按 BVID 共用。
- URL 中确实没有 BVID 时，才用 `new VideoInfo(aid).fetchInfo()` 解析；不要在每次列表浏览时请求 `view` 接口。
- 番剧的 BVID 与片段归属仍待验证，见第 13 节。

### 6.2 页面范围

首版只处理普通视频页：

```ts
urlInclude: videoUrls
```

后续加入番剧时改为：

```ts
urlInclude: [...videoUrls, ...bangumiUrls]
```

直播页不处理。

## 7. 播放调度

### 7.1 事件

在 `playerAgent.query.video.element()` 返回的 `<video>` / `<bwp-video>` 上监听：

- `timeupdate`：主循环，约 4 次/秒。
- `seeking` / `seeked`：区分用户主动跳转和跳过动作。
- `play` / `pause`：暂停时不自动 seek。
- `loadedmetadata`：刷新当前时间基准。
- 每 3 秒检查一次播放器元素是否被替换，必要时重新绑定。

`waiting` / `playing` / `ended` / `durationchange` 目前未单独监听；缓冲时 `timeupdate` 自然停止，回看重播时由 `pruneSkipped` 清理旧状态。

另在 `videoChange` 时重新绑定元素和状态。

### 7.2 状态

```ts
type Phase = 'idle' | 'loading' | 'ready' | 'error'

interface SessionState {
  bvid: string
  phase: Phase
  segments: SponsorSegment[]
  cancelled: Set<string>       // 用户撤销过的片段
  skipped: Set<string>         // 本次播放已跳过的片段
  lastTime: number             // 上一次 timeupdate 的位置
  lastSkip?: {
    segment: SponsorSegment
    from: number
    at: number
  }
  muteRestore?: boolean
}
```

### 7.3 判断顺序

每次 `timeupdate`：

1. 视频未播放、暂停、缓冲、或 `seeking` 时，只更新 `lastTime`，不做动作。
2. 计算 `t = video.currentTime`，找出覆盖 `t` 的启用片段。
3. 如果没有片段，恢复静音状态（如需要），更新 `lastTime`，结束。
4. 如果片段在 `cancelled` 中，跳过。
5. 如果 `t` 是用户主动 seek 进来的（`lastTime >= segment.start`），默认不自动跳过；`aggressive` 选项开启后才自动跳过。
6. 如果是自然播放进入，且片段是 `skip`：
   - 合并所有与当前片段重叠的 `skip` 区间，目标时间取最大 `end`。
   - 目标时间限制在 `video.duration - 0.1` 内。
   - `playerAgent.seek(target)`，失败时退回 `video.currentTime = target`。
   - 记录 `lastSkip`，加入 `skipped`，显示提示。
7. 如果是 `mute`（后续）：保存原静音状态，进入时静音，离开时恢复。
8. 更新 `lastTime`。

### 7.4 防止循环

- `skipped` 中的片段在 `currentTime` 离开区间前不再触发。
- `seeking` 事件中不要再次触发跳过；等 `seeked` 后再判断。
- 用户回看到片段起点前 0.5 秒以上时，从 `skipped` 中移除该片段，允许下一次自然进入时重新判断。
- `cancelled` 在当前视频会话内保持，不因回看而清除。
- 视频循环播放或重新播放时，`pruneSkipped` 会随 `currentTime` 回到起点清空 `skipped`。

### 7.5 撤销

- 跳过成功后保留 `lastSkip` 8 秒。
- 撤销入口：`Alt+Z` 快捷键；控制栏按钮（后续）；提示文案说明快捷键。
- 撤销时 `playerAgent.seek(from)`，把片段加入 `cancelled`，关闭提示。
- BE 的 `Toast` 不支持操作按钮，首版不要用 `v-html` 拼接可点击按钮；后续可做独立提示组件。

## 8. 界面与设置

### 8.1 进度条标记（M3 后续）

- 容器：`playerAgent.query.control.progress()`。
- 每个片段创建一个绝对定位的 `div`，`left = start / duration * 100%`，`width = (end - start) / duration * 100%`。
- 只允许动态写 `left` / `width`；颜色、圆角、层级等固定样式放进 SCSS，通过 `instantStyles` 注入。
- 类别用 CSS class 区分，不把服务端字符串直接写进 `style`。
- 标记容器 `pointer-events: none`，避免挡住进度条拖动；首版不支持点击标记跳转。

### 8.2 提示

- 跳过时显示 `Toast.info`：`已跳过「赞助」00:12–00:45，Alt+Z 撤销`。
- 类别名称使用本地映射表，禁止直接插入服务端 `category` / `description` 文本。
- 没有片段、请求失败、404 时不提示；调试模式输出 console。

### 8.3 设置项

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `server` | string | `https://bsb.prts.cc` | 兼容 SponsorBlock API 的服务器 |
| `enabledCategories` | string | `sponsor,selfpromo,intro,outro` | 逗号分隔的类别列表 |
| `showNotice` | boolean | `true` | 跳过时显示提示 |
| `aggressive` | boolean | `false` | 用户主动 seek 进片段时也自动跳过 |
| `debug` | boolean | `false` | 输出调试日志 |

类别多选首版用逗号分隔字符串，避免大量独立布尔选项；后续用 `extraOptions` 的自定义 Vue 组件替换为复选框。服务器地址需校验 `http(s)://`，允许 `http://localhost` 用于本地测试。进度条标记的 `showMarkers` 选项属于 M3，当前版本尚未提供。

## 9. 生命周期与清理

- `entry` 只注册一次 `videoChange` / `urlChange` 监听；用 `AbortController` 管理，避免反复开关导致重复回调。
- 每次视频变化：
  1. 递增 `generation`。
  2. 中止上一次请求和视频元素监听。
  3. 清空标记、状态、撤销记录。
  4. 解析 BVID，加载片段，绑定新元素。
- `unload`：
  - 中止请求，移除 `videoChange` / `urlChange` 监听。
  - 移除视频元素事件、进度条标记、快捷键监听。
  - 恢复静音状态，关闭提示和定时器。
- `reload`：重新执行与 `entry` 相同的启动流程。
- `entry` 中的异步回调必须检查 `generation`，避免旧视频的响应覆盖新视频状态。

## 10. 代码结构

在 BE 仓库中的目标结构：

```text
registry/lib/components/video/player/sponsor-skip/
├── index.ts          # defineComponentMetadata、entry、reload、unload
├── index.md          # 功能描述（自动注入 description）
├── api.ts            # hash、请求、校验、缓存、失败冷却
├── bvid.ts           # URL / 页面状态解析 BVID
├── types.ts          # 协议类型
├── scheduler.ts      # 片段筛选、区间合并、播放状态机、撤销
├── options.ts        # defineOptionsMetadata 与默认值
├── constants.ts      # 类别、默认服务器、TTL、提示时长
└── utils.ts          # 服务器与类别解析、时间格式化
```

M3 再加入 `ui.ts` 与 `style.scss`，用于进度条标记和控制栏按钮。

本仓库的 `src/` 与上述目录一一对应；`scripts/` 负责把源码同步进 BE 克隆并构建。

## 11. 构建与发布

### 11.1 源码与分支

- `main`：源码、设计文档、脚本；不提交构建产物。
- `build`：孤儿分支，只提交 `registry/dist/components/video/player/sponsor-skip.js`。
- 安装链接：

```text
https://raw.githubusercontent.com/zhnsanso/bilibili-evolved-sponsor-skip/build/registry/dist/components/video/player/sponsor-skip.js
```

- 如果使用 jsDelivr：

```text
https://cdn.jsdelivr.net/gh/zhnsanso/bilibili-evolved-sponsor-skip@build/registry/dist/components/video/player/sponsor-skip.js
```

### 11.2 构建流程

1. 将 `src/*` 同步到 `$BE_DIR/registry/lib/components/video/player/sponsor-skip/`。
2. 在 BE 仓库生成一个单入口构建脚本，调用 `buildByEntry`：

```ts
import { buildByEntry } from './registry/webpack/config'

const config = buildByEntry({
  src: './registry/lib/components/',
  type: 'component',
  entry: './registry/lib/components/video/player/sponsor-skip/index.ts',
})
```

3. 用 BE 自带的 `tsx` 执行脚本，走 BE 的 webpack 配置构建。
4. 产物位于 `registry/dist/components/video/player/sponsor-skip.js`，复制回本仓库的 `registry/dist/`。
5. 在 `build` 分支使用 `git add -f` 提交产物（`registry/dist/` 在 `main` 的 `.gitignore` 中）。

BE 构建会自动注入 `coreVersion` 和 `commitHash`。组件只能在不高于当前 BE 版本的环境运行；README 记录构建时的 BE 版本。不要手动伪造过新的 `coreVersion`。

### 11.3 自动更新

- 通过「链接添加」安装时，BE 记录 `FeatureSource`；`build` 分支的 raw 链接包含 `registry/dist/`，会被识别为 GitHub 源。
- 默认每 24 小时检查一次更新；组件详情可手动检查。
- 「本地浏览」安装没有 source，不会自动更新，只用于本地调试。
- 已配置 GitHub Actions：push 到 `main`（`src/`、`scripts/`、`package.json` 或工作流本身变化）时，checkout 固定 BE commit `5015359` 并重建本地 `master` 分支（避免 `sourceMappingURL` 变成 `HEAD`），用 Node 22 + pnpm 10.3.0 安装依赖、同步源码、构建、运行冒烟测试，产物有变化才提交到 `build` 分支。也可以在 Actions 页面手动触发。

## 12. 测试计划

### 12.1 纯函数测试

- SHA-256 前缀：固定 BVID 得到固定 4 位结果。
- 响应校验：缺失字段、非法时间、未知类别、超长 `end`、cid 过滤。
- 区间合并：重叠、相邻、嵌套片段。
- 状态判断：自然进入、用户 seek 进入、暂停、撤销、回看重置。

### 12.2 手动测试矩阵

| 场景 | 期望 |
| --- | --- |
| 有片段视频 | 自然进入片段时跳过一次，显示提示 |
| 无片段视频 | 无请求错误提示、无标记、无 console 报错 |
| 暂停在片段内 | 恢复播放时若仍在片段内，默认不自动 seek（避免覆盖用户操作） |
| 用户 seek 进片段 | 默认不自动跳过；`aggressive` 打开后才跳 |
| `Alt+Z` 撤销 | 回到跳过前的位置，本次会话不再自动跳过该片段 |
| 切换视频 / 换 P | 旧监听清理，新视频重新请求；多 P 按 cid 过滤 |
| 关闭再开启组件 | 不重复绑定、不重复跳过 |
| 刷新页面 | 正常加载，缓存未命中时只请求一次 |
| 服务器 404 / 超时 | 静默降级，不刷屏、失败冷却避免重复请求 |
| 番剧（后续） | 按未决方案验证 |

示例视频可用 `BV1bY4y1v7Mb`（原插件 README 提供的测试视频），片段数据可能随时间变化。

### 12.3 Node 冒烟测试

`scripts/smoke.mjs` 加载构建产物，并 stub `coreApis`、`videoChange`、`playerAgent`、视频元素和请求，覆盖自然跳过、重叠合并、cid 过滤、禁用类别、主动 seek、撤销和撤销后不再跳过。运行 `pnpm test`。

### 12.4 浏览器检查

- Chrome / Edge + Tampermonkey 为主；Firefox 后续验证。
- 检查 console 是否有未捕获异常、重复监听、请求风暴。
- 检查卸载后视频静音、标记、快捷键是否恢复。

## 13. 风险与未决问题

| 风险 / 问题 | 处理 |
| --- | --- |
| GPL 污染 | 只按公开 API 和文档重写；不复制代码、样式、图标；提交前检查相似度。 |
| 默认服务器可用性 / 条款 | 服务器可配置；README 说明第三方数据；必要时自建服务端。 |
| 番剧的片段归属 | 首版不支持；实测 ep / ss 的 BVID 与片段数据后再决定是否加入 `bangumiUrls`。 |
| 多 P 的片段归属 | 已按 `cid` 过滤；缺少 `cid` 的旧数据仍会回退为按 BVID 共用。 |
| 播放器 DOM / A-B 测试 | 使用 `playerAgent`，不写死选择器；标记失败时降级为仅跳过。 |
| 自动跳过打扰用户 | 默认只在自然播放进入时跳；提供撤销和关闭类别。 |
| 请求频率 / 429 | 前缀缓存、并发合并、失败冷却；不在 `timeupdate` 中发请求。 |
| 隐私 | 只发 hash 前缀；不发送账号、Cookie；README 明确第三方请求。 |
| 自动更新覆盖 | `build` 分支强制推送会让用户下次检查时更新；不提供灰度，保持向后兼容。 |
| BE API 变动 | 固定构建时的 BE 版本；升级 BE 后重新构建并回归。 |
| 商标 / 关联误解 | 仓库和组件名不使用 SponsorBlock / BilibiliSponsorBlock / 小电视空降助手；README 声明非官方。 |

## 14. 未来 PR 清单

- [ ] 源码移到 `registry/lib/components/video/player/sponsor-skip/`。
- [ ] `index.ts` 使用 `defineComponentMetadata`，`name: 'sponsorSkip'`，`displayName` 清晰，`author` 为 GitHub 用户名和主页。
- [ ] `tags: [componentsTags.video]`，`urlInclude` 使用 `videoUrls` / `bangumiUrls`。
- [ ] 描述只写在 `index.md`，metadata 中不手写 `description`。
- [ ] `reload` / `unload` 成对，清理完整。
- [ ] 固定样式放 `style.scss`，通过 `instantStyles` 注入；不把固定 CSS 写进 TS 字符串。
- [ ] 不提交 `registry/dist`、`doc/features`、`node_modules`。
- [ ] 运行 `pnpm run check-pr-files`、`pnpm run type`、`pnpm run lint-check`。
- [ ] PR 基分支为 `preview-features`；一个 PR 只做这一件事。
- [ ] 如果代码含 GPL 内容：不要 PR，改走 `registry/lib/docs/third-party.ts` 第三方登记。
