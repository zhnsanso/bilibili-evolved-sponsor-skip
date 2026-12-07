# 技术构想

## 1. 背景

B 站视频中经常出现赞助、软广、片头片尾、三连提示等片段。BilibiliSponsorBlock/plugin 通过浏览器扩展的 background 请求、React 设置页和 content script 实现了自动跳过，但它的架构无法直接运行在 Bilibili-Evolved（下称 BE）的组件沙箱中，且采用 GPL-3.0 许可。

本项目从头实现一个 BE 组件，使用与 SponsorBlock 兼容的公开 API，只保留自用所需的核心能力；源码保持 BE 规范，未来可以整理成 PR。

## 2. 目标与边界

### 2.1 目标

- 普通视频、`av` 页面、番剧、课程、连播页按 BVID 获取社区标注片段。
- 支持 `skip` 与 `mute`：跳过片段，或在其播放期间静音并在结束后恢复原状态。
- 每个类别可单独选择 `off` / `overlay` / `manual` / `auto`，默认只自动处理原有四个类别。
- 多服务器按顺序故障转移；404 作为权威空结果，5xx / 超时 / 网络错误才切换。
- 支持最短片段时长、提前提示、手动处理、UP 主片头本地规则、提示样式与 BE 快捷键动作。
- 通过功能库「链接添加」安装，公开仓库负责分发与自动更新。
- 保持 MIT 许可，不复制 GPL-3.0 项目的代码、样式和图标。

### 2.2 非目标

- 不破解大会员、付费内容，不绕过地区限制、验证码、频率限制或账号封禁。
- 不实现直播、移动端 H5 或 App 端功能。
- 不移植原扩展的 background、options page、popup、React UI 和多语言框架。
- 不做片段提交、投票、贡献统计、警告、账号身份或「收益」统计。
- 不处理 `full` / `poi`；`exclusive_access`、`aigc` 等只提供完整视频标签的类别忽略。
- 不做倍速、章节渲染、控制栏常驻按钮、状态挂件和独立浏览器扩展。
- 不把 BE 核心代码打包进组件产物。

## 3. 关键约束

| 约束 | 说明 |
| --- | --- |
| 运行时 | 组件由 BE 以单文件 UMD bundle 加载，运行在页面上下文。 |
| 请求 | 优先使用页面 `fetch`（服务器 CORS 为 `*`）读取状态码；失败后退回 `GM_xmlhttpRequest`，再退回只返回响应体的 `monkey`。 |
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
      ├── videoChange({ aid, cid }) ──► bvid.ts: aid 转 BVID, URL / __INITIAL_STATE__ 回退
      │                                 └── getUploaderMid(): 校验 BVID 后读取 owner.mid / 页面链接
      │
      ├── api.ts ──► SHA-256(BVID) 前 4 位 ──► {server}/api/skipSegments/{prefix}
      │        │                              ├── fetch → GM_xmlhttpRequest → monkey
      │        │                              ├── 404 权威空结果 / 5xx 故障转移
      │        │                              └── 每服务器失败冷却 + 前缀缓存 + 并发合并
      │        │
      │        └── server-health.ts ──► localStorage 记录失败次数与冷却结束时间
      │
      ├── utils.ts ──► 类别模式解析、最短时长过滤、UP 主规则解析
      │
      ├── scheduler.ts ◄── video 事件（timeupdate / seeking / play / pause ...）
      │        │
      │        ├── 类别模式: off / overlay / manual / auto
      │        ├── auto skip ──► playerAgent.seek(end) + 合并 + 撤销状态
      │        ├── auto mute ──► 保存原静音状态, 静音 / 恢复
      │        ├── manual ─────► 播放器卡片按钮 / 快捷键
      │        ├── advance ────► 片段开始前提示 + 「本次不跳」
      │        └── uploader ───► 本地片头规则, 每视频一次, 8 秒重置保护
      │
      ├── notice.ts ──► 播放器内卡片, 样式 / 倒计时 / 按钮 / Toast 回退
      ├── markers.ts ─► 进度条标记, 悬浮提示与当前片段高亮
      ├── sound.ts ───► WebAudio 生成轻提示音
      └── ExtraOptions.vue ──► 类别矩阵、UP 主规则、提示样式、清除冷却
```

核心原则：**取数据与播放决策分离**。API 层只负责返回经过校验的片段数组；调度层只做纯计算和播放器动作；UI 层只读状态，不反向决定是否跳过。

## 5. 数据协议

### 5.1 服务器

- 默认按顺序尝试：
  1. `https://bsb.prts.cc`
  2. `https://bsb.mugendaimewtype.com`
- 用户可配置多行服务器列表；旧版 `server` 在 `servers` 保持默认值时继续生效。
- 每台服务器单独记录失败次数与冷却：
  - 30 秒、5 分钟、15 分钟、1 小时、6 小时、24 小时逐级递增。
  - 成功一次即清零；设置面板可手动清除。
  - 记录保存在 `localStorage`，损坏或不可写时退回内存状态。
- 健康检查 `GET {server}/api/ready` 只用于调试，不进入主流程。
- README 说明数据来自第三方，不保证可用性。

### 5.2 查询

```text
prefix = hex(SHA-256(bvid)).slice(0, 4)   // 小写
GET {server}/api/skipSegments/{prefix}
```

- 只发送 4 位十六进制前缀，不发送完整 BVID；服务端只能看到前缀、IP 和 UA。
- 前缀只有 16 位，响应中可能包含其他视频；客户端必须用 `videoID === bvid` 精确匹配。
- 状态语义：
  - `404`：该前缀没有片段，是权威空结果，不再询问镜像。
  - `2xx` + 数组：按 `videoID` 过滤；没有当前视频时视为空。
  - `5xx`、超时、网络错误、非数组响应：记录失败并切换到下一台。
- 全部服务器失败或都在冷却期时静默降级，不弹错误提示；调试模式输出 console。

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
}

interface SegmentGroup {
  videoID: string
  segments: SponsorSegment[]
}
```

本地还会生成 `source: 'uploader'` 的合成片段，不经过 API。

校验规则：

- 顶层必须是数组；`segments` 必须是数组。
- `start` / `end` 必须是有限数字，`0 <= start < end`。
- `end` 超过视频时长时由调度层截断；`start` 超过时长时忽略。
- `cid` 存在时只保留当前分 P 的片段；缺失 `cid` 的旧数据继续按 BVID 使用。
- 未知 `category` 保留但默认模式为 `off`；未知 `actionType` 忽略；缺失 `actionType` 按 `skip` 处理。
- `UUID` 只用于去重、标记和撤销状态；缺失时生成 `bvid:start:end:category`。

### 5.4 请求实现

按可用性和能力依次尝试：

1. 页面 `fetch`：
   - 能读取 HTTP 状态码，是主路径。
   - 使用 `AbortController` 在 6 秒后中止。
   - 超时直接视为该服务器失败，不再用油猴请求重复等待。
2. `GM_xmlhttpRequest`：
   - 页面 CSP 或 CORS 导致 fetch 失败时使用。
   - 同样读取状态码，带 6 秒超时和外部计时器兜底。
3. BE 的 `monkey`：
   - 前两者都不可用时使用，只能拿到响应体。
   - 数组按 200 处理，其余按 404 / 空结果处理；无法参与精确故障转移。
   - `monkey` 没有处理 `ontimeout`，组件额外用计时器兜底。

不发送自定义 UA、Cookie 或账号信息。组件卸载时用 `generation` 令牌丢弃迟到响应。

### 5.5 缓存与并发

- 内存 `Map<servers.join('|') + '|' + prefix, { expiresAt, groups }>`。
- 非空数组缓存 6 小时；空数组缓存 10 分钟；网络错误不缓存。
- 最多保留 100 个前缀，超出后按插入顺序淘汰最旧的条目。
- 同一服务器集合 + 前缀的并发请求合并为一个 Promise。
- 缓存键包含服务器列表与顺序，修改列表后不会命中旧配置的缓存。
- 失败冷却在缓存之前生效：冷却中的服务器不会参与本次请求。

## 6. 视频识别

### 6.1 aid → BVID

`videoChange` 回调提供 `{ aid, cid }`，这是最可靠的入口：普通视频、`av` 页面、番剧、课程和连播页都会经过同一个播放器观察器。`aid` 与 BVID 是同一编号的两种表示，`bvid.ts` 用公开的 base58 变换在本地计算，不发额外请求。

```ts
const bvid = aidToBvid(aid) ?? getCurrentBvid()
```

`getCurrentBvid()` 仅在回调缺失 `aid` 时作为回退，依次尝试：

1. URL 路径中的 `BV1...`；
2. `/video/av123` 或查询参数 `bvid`；
3. `__INITIAL_STATE__` 中的 `bvid` / `videoData.bvid` / `epInfo.bvid`；
4. `__INITIAL_STATE__` 中的 `aid` / `videoData.aid` / `epInfo.aid`，再转 BVID。

`cid` 优先取回调值，其次读取 `__INITIAL_STATE__` 的 `cid` / `videoData.cid` / `epInfo.cid`。当前分 P 的 `cid` 用于过滤服务端片段；旧数据缺少 `cid` 时回退为按 BVID 共用。

不调用 `VideoInfo` 或 `view` 接口，避免列表浏览和切换视频时产生额外请求。

### 6.2 页面范围

```ts
urlInclude: playerUrls
```

`playerUrls` 覆盖普通视频、番剧、课程、`player.bilibili.com` 嵌入播放器；连播页的地址本身已在 `videoUrls` 中，BVID 由播放器回调补全，不再依赖从 URL 猜测。直播页不处理。

### 6.3 UP 主 mid

本地片头规则需要当前视频上传者的 mid：

1. 读取 `__INITIAL_STATE__` 的 `videoData.owner.mid`、`upData.mid`、`epInfo.upInfo.mid` 等；
2. 若页面状态带有 BVID，则必须与当前 BVID 一致，避免单页切换时误用上一个视频的 UP 主；
3. 状态不匹配时读取主播放器区域的 UP 主主页链接（`.up-info-container` / `#v_upinfo`）；
4. 两者都取不到时不应用规则。

在视频元素绑定、`loadedmetadata` 和 3 秒周期检查时都会重新解析，因此播放器初始化早于组件挂载时仍能补上。不发起额外请求。

## 7. 播放调度

### 7.1 事件

在 `playerAgent.query.video.element()` 返回的 `<video>` / `<bwp-video>` 上监听：

- `timeupdate`：主循环，约 4 次/秒。
- `seeking` / `seeked`：区分用户主动跳转和跳过动作。
- `play` / `pause`：暂停时不自动 seek。
- `loadedmetadata`：刷新时间基准并重新解析 UP 主 mid。
- `durationchange`：重绘进度条标记。
- `volumechange`：识别用户手动取消静音。
- 每 3 秒检查一次播放器元素是否被替换，必要时重新绑定并补画标记。

另在 `videoChange` 时重新绑定元素和状态。

### 7.2 状态

```ts
interface LastAction {
  kind: 'skip' | 'mute'
  ids: string[]       // 被合并处理的片段 UUID
  from: number        // 撤销时回到的位置
  at: number
}

interface MuteState {
  ids: string[]
  start: number
  until: number
  wasMuted: boolean   // 进入片段前的静音状态
  manual: boolean     // 由手动模式启动
}

interface SessionState {
  bvid / cid / uploaderMid
  rawSegments: SponsorSegment[]       // API 返回的原始片段
  segments: SponsorSegment[]          // 过滤 + UP 主片头后的实际片段
  modes: Map<string, CategoryMode>    // 类别 → 模式
  uploaderRules: Map<string, number>  // mid → 秒数
  cancelled: Set<string>
  skipped: Set<string>
  advanceShown / overlayShown: Set<string>
  lastTime / lastAction / muteState
}
```

### 7.3 类别模式

`parseCategoryModes(enabledCategories, categoryModes)`：

1. 旧版 `enabledCategories` 中的类别先按 `auto` 处理。
2. `categoryModes` 中的显式 `类别:模式` 覆盖旧设置。
3. 两者都为空时回到默认四个类别 `auto`，保证新安装和旧设置都能工作。
4. 未出现的类别一律 `off`，包括新增的 `padding`、`jumpscare`。

模式语义：

- `off`：不处理、不提示、不画标记。
- `overlay`：进入片段时显示一次信息卡片，不改变播放。
- `manual`：进入片段时显示按钮；用户点击后才跳过 / 静音。
- `auto`：自然进入时自动处理。

`mute` 片段同样接受四种模式；`manual` / `overlay` 不会自动静音，属于「合理降级」，不额外限制 UI。

### 7.4 判断顺序

每次 `timeupdate`：

1. 取 `t = video.currentTime`；`seeking`、暂停或跳过后的 1.5 秒保护期内只更新 `lastTime`，不启动新动作。
2. 刷新设置键；类别模式、最短时长、UP 主规则变化时重建片段列表和标记。
3. 先处理静音状态：仍在当前合并区间内则保持；越过终点或回退到起点前则恢复；命中相邻 `mute` 片段则延长。
4. 不在静音区间时，若允许启动，查找 `auto` 的 `mute` 片段；自然进入才静音。
5. 清理已回退到起点之前的 `skipped` 记录；`advanceShown` / `overlayShown` 在本次视频内保持，避免反复提示。
6. 查找 `auto` 的 `skip` 片段；自然进入才跳过。
7. `manual` 片段显示操作卡片；`overlay` 片段显示一次信息卡片。
8. 提前提示：只针对 `skip`，在片段开始前 N 秒显示；手动模式提供「跳过」，自动模式提供「本次不跳」。
9. 合并所有与当前片段重叠 / 相邻的 `skip` 区间，目标取最大 `end`，限制在 `duration - 0.1`。
10. `playerAgent.seek(target)`，失败时退回 `video.currentTime = target`；记录 `lastAction`，加入 `skipped`。
11. 跳到目标后刷新静音状态；刷新提示卡片和标记高亮。

### 7.5 静音

- `mute` 片段只改变 `video.muted`，不改变 `volume`，也不写入用户设置。
- 进入前记录 `wasMuted`；离开后恢复原状态，避免覆盖用户原本的静音。
- 相邻或重叠的 `mute` 片段合并成一个连续区间，避免中途闪回声音。
- 同一时刻既有 `skip` 又有 `mute` 时，跳过会先保留当前静音状态；目标位置已不在静音区间时恢复声音。
- 用户在静音区间内手动打开声音（`volumechange` 且 `muted === false`）视为主动取消，该次播放不再对这些片段静音。
- 手动模式启动的静音使用同一套状态机，区别只是不要求自然进入。

### 7.6 跳过与合并

- 自动跳过只处理 `auto`；手动按钮和「立即跳过」快捷键可以处理当前 `manual` 或 `auto` 片段。
- 合并范围包括 `auto` 和 `manual` 的 `skip`，但不包括 `overlay` / `off`。
- 已取消（撤销、本次不跳）的片段不参与合并。
- UP 主片头作为 `source: 'uploader'` 的 `skip` 片段参与合并；若社区片头更长，跳到更远的位置。
- 最短时长过滤在合并模式之前执行：同一动作下相邻 / 重叠的短片段先连成一组，用整组跨度判断，避免误删连在一起的短片段。
- 用户主动 seek 进入片段时默认不处理；`aggressive` 开启后也处理。UP 主片头在视频开头 8 秒内始终允许应用。

### 7.7 提前提示与手动处理

- 提前提示默认关闭（`advanceNoticeSeconds = 0`），避免默认增加干扰；可在设置中开 0–5 秒。
- 同一片段只提示一次；用户点「本次不跳」后加入 `cancelled`，本次视频不再处理。
- 手动卡片常驻到用户操作或离开片段；离开后自动关闭。
- 提示关闭（`showNotice = false`）时，提前提示和 overlay 不显示，但手动模式的按钮仍然显示，否则手动模式无法使用。

### 7.8 撤销与快捷键

- 跳过或静音成功后保留 `lastAction` 8 秒。
- 撤销入口：
  - 播放器内卡片的「撤销」按钮；
  - 内置 `Alt+Z` 监听（不依赖 BE 快捷键组件）；
  - BE 快捷键动作 `sponsorSkipUndo`（默认也是 `Alt+Z`）。
- 跳过撤销：`playerAgent.seek(from)`，把合并的片段全部加入 `cancelled`。
- 静音撤销：恢复进入前的静音状态，并把片段加入 `cancelled`。
- 其他快捷键动作：
  - `sponsorSkipCurrent`（默认 `Alt+S`）：跳过当前片段，或向前 10 秒内最近的片段。
  - `sponsorSkipToggleMute`（默认 `Alt+M`）：开关静音，不写入自动静音状态。
- 动作返回布尔值，交由 BE keymap 决定是否阻止默认行为。
- 内置 `Alt+Z` 始终保留，作为快捷键组件未启用时的兜底；两者同时绑定不会重复执行，第二次调用会因 `lastAction` 已清空而返回 false。

### 7.9 防止循环

- `skipped` 中的片段在 `currentTime` 离开区间前不再触发。
- `seek` 后立即设置 `lastTime = target`，并用 1.5 秒的 `skipInProgress` 保护窗口忽略播放器迟到的事件。
- `seeking` 事件中不触发跳过；等 `seeked` 后再判断。
- 用户回看到片段起点前 0.5 秒以上时，从 `skipped` 中移除该片段，允许下一次自然进入时重新判断。
- `cancelled` 在当前视频会话内保持，不因回看而清除。
- `advanceShown` / `overlayShown` 在当前视频会话内保持，避免回看时重复弹卡片。
- 视频循环播放或重新播放时，`pruneSkipped` 会随 `currentTime` 回到起点清空 `skipped`。

### 7.10 UP 主片头

- 规则格式：每行 `mid=秒数`，秒数限制 1–300；同一 mid 取较大值。
- 命中当前 UP 主时生成 `0–秒数` 的合成 `intro` 片段，始终 `auto`。
- 每视频只执行一次：`skipped` 中的 UUID 在片头起点不会被 `pruneSkipped` 清除。
- 播放器初始化可能把进度重置回 0：8 秒窗口内、当前时间仍小于 1 秒时，允许清除 `skipped` 并重试，最多 2 次。
- 规则只保存在设置字符串中，不上传、不写账号数据。

## 8. 界面与设置

### 8.1 提示卡片

- 挂在 `playerAgent.query.playerArea()`，网页全屏和全屏时仍然可见。
- 文案：`已跳过「赞助」0:12–0:45` / `已静音「赞助」1:10–1:20`。
- 类别名称使用本地映射表，禁止直接插入服务端 `category` / `description` 文本。
- 结构：标题、补充说明、按钮组、倒计时条。
- 样式：
  - `full`：完整；
  - `mini`：较小字号、隐藏补充说明；
  - `faded`：透明背景、降低对比度。
- 停留时长可配 0–15 秒；0 表示常驻到下一次提示或用户操作。Toast 回退最长 8 秒。
- 提示音默认关闭；开启后用 WebAudio 生成 880Hz、约 120ms 的短音，不加载外部资源；自动播放受限时静默失败。
- 播放器容器不可用或 Node 冒烟测试中回退为 `Toast.info`，按钮以文字形式列出。
- 没有片段、请求失败、404 时不提示；调试模式输出 console。

### 8.2 进度条标记

- 容器：`playerAgent.query.control.progress()` 返回的 `.bpx-player-progress`，实际挂载到内部 `.bpx-player-progress-wrap`。
- 每个片段创建一个绝对定位的 `span`，`left = start / duration * 100%`，`width = (end - start) / duration * 100%`。
- 只允许动态写 `left` / `width`；颜色、圆角、层级等固定样式放进 `sponsor-skip.scss`，通过 metadata 的 `instantStyles` 注入。
- 类别用 CSS class 区分；`manual` / `overlay` 降低透明度，`active` 提高亮度并加轻描边。
- 标记层和悬浮提示 `pointer-events: none`，不阻挡进度条拖动；不支持点击标记跳转。
- 悬浮提示由进度条上的 `pointermove` 计算时间位置，显示类别、动作、时间范围和模式。
- 如果进度条内部不是 `position: relative`，临时设置并在清理时恢复原值。
- 播放器重建导致标记脱离文档时，由 3 秒周期检查触发重绘；重绘失败只影响标记，不影响跳过和静音。

### 8.3 设置项

| 选项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `server` | string | `https://bsb.prts.cc` | 旧版单服务器，隐藏；`servers` 为默认时生效 |
| `servers` | string | 主 + 备两行 | 按顺序尝试的服务器列表 |
| `enabledCategories` | string | `sponsor,selfpromo,intro,outro` | 旧版类别列表，隐藏；映射为 `auto` |
| `categoryModes` | string | 空 | `类别:模式` 覆盖项，隐藏；由矩阵 UI 写入 |
| `showNotice` | boolean | `true` | 显示操作提示与撤销按钮 |
| `advanceNoticeSeconds` | number | `0` | 提前提示秒数，0 关闭，最大 5 |
| `noticeDuration` | number | `5` | 提示停留秒数，0 常驻，最大 15 |
| `noticeStyle` | string | `full` | 提示样式，隐藏；由 UI 选择 |
| `noticeSound` | boolean | `false` | 播放 WebAudio 轻提示音 |
| `aggressive` | boolean | `false` | 用户主动 seek 进片段时也自动处理 |
| `muteSegments` | boolean | `true` | 自动静音 `mute` 片段 |
| `minSkipDuration` | number | `0` | `skip` 最短时长，最大 30 秒 |
| `minMuteDuration` | number | `0` | `mute` 最短时长，最大 30 秒 |
| `uploaderIntroRules` | string | 空 | `mid=秒数` 多行规则，隐藏；由 UI 编辑 |
| `showProgressMarkers` | boolean | `true` | 在进度条上标记片段 |
| `debug` | boolean | `false` | 输出调试日志 |

- 旧设置缺少新字段时按默认值处理；`enabledCategories` 为空且 `categoryModes` 为空时回到默认四个类别。
- 服务器列表、类别模式、UP 主规则变化后，下次视频切换 / 重新加载生效；其余设置即时生效。
- 类别矩阵、UP 主规则、提示样式和「清除失败冷却」放在 `extraOptions` 自定义 Vue 组件中，不放进「功能」挂件。

### 8.4 快捷键

- 通过组件 metadata 的 `plugin.setup` 注册：
  - `keymap.actions`：三个动作及其显示名；
  - `keymap.presets`：`alt z` / `alt s` / `alt m`。
- 用户可在 BE 快捷键设置中重新绑定；组件不覆盖用户绑定。
- 内置 `Alt+Z` 监听保留，只在没有快捷键组件时起兜底作用。
- 输入框、文本域和 `contenteditable` 中不响应内置快捷键。

## 9. 生命周期与清理

- `entry` 启动一个 `SponsorSkipper`，只注册一次 `videoChange` 监听；用 `AbortController` 管理，避免反复开关导致重复回调。
- 每次视频变化：
  1. 递增 `generation`。
  2. 恢复静音、关闭提示、清除标记、解绑旧视频元素。
  3. 解析 BVID / cid，清空片段、UP 主 mid 与撤销记录。
  4. 绑定新元素、解析 UP 主、加载片段；请求返回时检查 `generation`，丢弃旧视频的响应。
- `unload`：
  - 中止 `videoChange` 监听，移除快捷键和周期检查。
  - 移除视频元素事件、进度条标记和悬浮提示。
  - 恢复静音状态，关闭提示和定时器。
  - 清空 BVID、cid、片段、模式与撤销状态。
- `reload`：销毁旧实例，用最新设置重新执行与 `entry` 相同的启动流程。
- `scripts/smoke.mjs` 在 Node 中多次调用 `entry` / `unload`，检查清理路径不会残留监听或抛错。

## 10. 代码结构

在 BE 仓库中的目标结构：

```text
registry/lib/components/video/player/sponsor-skip/
├── index.ts             # defineComponentMetadata、instantStyles、entry、reload、unload、keymap plugin
├── index.md             # 功能描述（自动注入 description）
├── ExtraOptions.vue     # 类别矩阵、UP 主规则、提示样式、清除冷却
├── api.ts               # hash、fetch/GM/monkey 请求、校验、缓存、故障转移
├── bvid.ts              # aid → BVID、cid、UP 主 mid、URL / __INITIAL_STATE__ 回退
├── server-health.ts     # 每服务器失败次数与冷却持久化
├── types.ts             # 协议与模式类型
├── scheduler.ts         # 片段筛选、类别模式、区间合并、状态机、手动/提前提示、撤销
├── notice.ts            # 播放器内提示卡片, Toast 回退
├── markers.ts           # 进度条标记、悬浮提示、当前片段高亮
├── sound.ts             # WebAudio 轻提示音
├── sponsor-skip.scss    # 卡片、标记、类别颜色、模式透明度
├── options.ts           # defineOptionsMetadata 与默认值
├── constants.ts         # 类别、服务器、TTL、冷却、提示时长
└── utils.ts             # 服务器/模式/规则解析、最短时长过滤、时间格式化
```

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

当前仍固定 BE `5015359`（`coreVersion` 2.12.0）。`ExtraOptions.vue` 会作为同一 UMD 产物的一部分打入，产物约 71 KiB；这是单文件组件的预期体积。

### 11.3 自动更新

- 通过「链接添加」安装时，BE 记录 `FeatureSource`；`build` 分支的 raw 链接包含 `registry/dist/`，会被识别为 GitHub 源。
- 默认每 24 小时检查一次更新；组件详情可手动检查。
- 「本地浏览」安装没有 source，不会自动更新，只用于本地调试。
- GitHub Actions：push 到 `main`（`src/`、`scripts/`、`package.json` 或工作流本身变化）时，checkout 固定 BE commit `5015359` 并重建本地 `master` 分支（避免 `sourceMappingURL` 变成 `HEAD`），用 Node 22 + pnpm 10.3.0 安装依赖、同步源码、构建、运行冒烟测试，产物有变化才提交到 `build` 分支。也可以在 Actions 页面手动触发。

## 12. 测试计划

### 12.1 测试重点

当前没有独立的单元测试框架，以下逻辑由 `scripts/smoke.mjs` 直接加载构建产物覆盖：

- SHA-256 前缀：固定 BVID 得到固定 4 位结果。
- 响应校验：缺失字段、非法时间、未知类别、超长 `end`、cid 过滤。
- 区间合并：重叠、相邻、嵌套片段。
- 状态判断：自然进入、用户 seek 进入、暂停、撤销、回看重置。
- 类别模式：`off` / `overlay` / `manual` / `auto`。
- 服务器：fetch 故障转移、404 权威空结果、旧版 `server`、`monkey` 回退。
- 最短时长与 UP 主片头。
- 提前提示、手动跳过、快捷键动作。
- 静音、手动取消静音、静音撤销。

### 12.2 Node 冒烟测试

运行 `pnpm test`。脚本 stub `coreApis`、`videoChange`、`playerAgent`、视频元素、`fetch`、`GM_xmlhttpRequest` 和 `monkey`，每个场景重新 `entry` / `unload`，覆盖：

- 主服务器 503 → 镜像 200，重叠跳过合并，撤销，静音与手动取消；
- 主服务器 404 → 不请求镜像；
- 手动模式提示 → 快捷键跳过 → 快捷键撤销；
- overlay / off / auto 三种模式；
- 最短时长：短片段忽略、相邻短片段合并达标、长片段保留；
- 提前提示只显示一次，进入片段后自动跳过；
- UP 主片头规则命中与页面状态 BVID 不匹配时不生效；
- 旧版自定义 `server` 在默认 `servers` 下继续生效；
- 缺少 fetch / GM 时退回 `monkey`。

### 12.3 浏览器回归矩阵

| 场景 | 期望 |
| --- | --- |
| 类别矩阵修改 | 表格即时写入设置，播放中下次判断生效 |
| 仅提示 | 卡片出现一次，不改变时间与静音 |
| 手动模式 | 卡片按钮可跳过 / 静音，本次不处理后不再提示 |
| 提前提示 | 片段前 N 秒出现，自动模式有「本次不跳」，手动模式有「跳过」 |
| 提示样式 / 停留 0 秒 / 提示音 | 迷你、淡化、常驻和声音符合设置 |
| 主服务器 503 / 断网 | 自动切换镜像；控制台无未捕获异常 |
| 主服务器 404 | 不请求镜像，无标记、无提示 |
| 全部服务器冷却 | 静默降级；清除冷却后下一视频恢复 |
| UP 主规则 | 命中后跳到指定秒数，仅一次；切换视频不误用上一个 UP 主 |
| 进度条标记 | 模式透明度、当前高亮、悬浮提示正确，拖动不被拦截 |
| 快捷键 | 默认 `Alt+Z` / `Alt+S` / `Alt+M` 生效，重绑后旧键不误触发 |
| 切换视频 / 换 P | 旧监听、标记、提示、静音状态清理；新视频重新请求 |
| 关闭再开启组件 | 不重复绑定、不重复跳过 |
| 刷新页面 | 正常加载，缓存未命中时只请求一次 |

示例视频可用 `BV1bY4y1v7Mb`（原插件 README 提供的测试视频），片段数据可能随时间变化。

### 12.4 浏览器检查

- Chrome / Edge + Tampermonkey 为主；Firefox 后续验证。
- 检查 console 是否有未捕获异常、重复监听、请求风暴。
- 检查 fetch 是否被页面 CSP 拦截；被拦截时应能看到 GM 或 monkey 请求成功。
- 检查卸载后视频静音、标记、悬浮提示、快捷键是否恢复。

## 13. 风险与未决问题

| 风险 / 问题 | 处理 |
| --- | --- |
| GPL 污染 | 只按公开 API 和文档重写；不复制代码、样式、图标；提交前检查相似度。 |
| 默认服务器可用性 / 条款 | 服务器可配置、可故障转移；README 说明第三方数据；必要时自建服务端。 |
| 页面 CSP 阻止 fetch | fetch 失败后退回 GM_xmlhttpRequest，再退回 monkey；三者都不可用时静默降级。 |
| 404 与镜像数据不一致 | 按协议把主服务器 404 视为权威空结果；镜像只在失败时使用。 |
| 失败冷却导致长时间不用主服务器 | 冷却逐级递增但成功后清零；设置可手动清除；首个阶梯仅 30 秒。 |
| 番剧 / 连播的片段归属 | 用播放器回调的 aid 计算 BVID，与普通视频一致；callback 缺失时才读页面状态。 |
| 多 P 的片段归属 | 已按 `cid` 过滤；缺少 `cid` 的旧数据仍会回退为按 BVID 共用。 |
| 页面状态里的 UP 主是上一个视频 | 用当前 BVID 校验 `videoData.bvid`；不匹配时改读主播放器链接。 |
| 播放器 DOM / A-B 测试 | 使用 `playerAgent`，不写死播放器选择器；标记失败时降级为仅跳过。 |
| 静音覆盖用户操作 | 记录进入前状态并恢复；用户手动开声音后取消该次静音；提供撤销。 |
| 自动跳过打扰用户 | 默认只自动处理原有四类；新增类别默认关闭；提供提示、撤销和手动模式。 |
| 提示卡片挡住播放器 | 卡片不接收指针事件，只有按钮可点击；标记层完全不拦截拖动。 |
| 请求频率 / 429 | 前缀缓存、并发合并、失败冷却；不在 `timeupdate` 中发请求。 |
| 隐私 | 只发 hash 前缀；不发送账号、Cookie；故障转移会向列表内多个服务器发送同一前缀。 |
| 自动更新覆盖 | `build` 分支更新后，用户下次检查更新时生效；不提供灰度，保持向后兼容。 |
| BE API 变动 | 固定构建时的 BE 版本；升级 BE 后重新构建并回归。 |
| 商标 / 关联误解 | 仓库和组件名不使用 SponsorBlock / BilibiliSponsorBlock / 小电视空降助手；README 声明非官方。 |

## 14. 未来 PR 清单

- [ ] 源码移到 `registry/lib/components/video/player/sponsor-skip/`。
- [ ] `index.ts` 使用 `defineComponentMetadata`，`name: 'sponsorSkip'`，`displayName` 清晰，`author` 为 GitHub 用户名和主页。
- [ ] `tags: [componentsTags.video]`，`urlInclude` 使用 `playerUrls`。
- [ ] 描述只写在 `index.md`，metadata 中不手写 `description`。
- [ ] `reload` / `unload` 成对，清理完整。
- [ ] 固定样式放 `sponsor-skip.scss`，通过 metadata 的 `instantStyles` 注入；不把固定 CSS 写进 TS 字符串。
- [ ] 不提交 `registry/dist`、`doc/features`、`node_modules`。
- [ ] 运行 `pnpm run check-pr-files`、`pnpm run type`、`pnpm run lint-check`。
- [ ] PR 基分支为 `preview-features`；一个 PR 只做这一件事。
- [ ] 如果代码含 GPL 内容：不要 PR，改走 `registry/lib/docs/third-party.ts` 第三方登记。
