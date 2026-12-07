# bilibili-evolved-sponsor-skip

[![build](https://github.com/zhnsanso/bilibili-evolved-sponsor-skip/actions/workflows/build.yml/badge.svg)](https://github.com/zhnsanso/bilibili-evolved-sponsor-skip/actions/workflows/build.yml)

非官方 [Bilibili-Evolved](https://github.com/the1812/Bilibili-Evolved) 组件：从兼容 SponsorBlock API 的服务获取 B 站视频的社区标注片段，在自然播放进入启用的片段时自动跳过、静音，或交给用户手动处理。

> 当前状态：**0.3.0 源码完成**，`pnpm build` 与 Node 冒烟测试通过。普通视频的自动跳过、撤销、静音、提示、进度条标记已在 0.2.0 浏览器实测；类别模式、多服务器、UP 主片头等 0.3.0 新功能的浏览器回归清单见 [docs/design.md](docs/design.md)。

## 功能

### 片段处理

- 通过播放器回调的 `aid` 计算 BVID，覆盖普通视频、`av` 页面、番剧 `ep` / `ss`、稍后再看 / 收藏夹 / UP 连播和多 P 切换
- 每个类别可单独选择「关闭 / 仅提示 / 手动 / 自动」：
  - **关闭**：不处理、不提示、不画标记
  - **仅提示**：进入片段时显示一次片段信息，不改变播放
  - **手动**：进入片段时显示「跳过 / 本次不处理」按钮，由用户决定
  - **自动**：自然播放进入片段时直接跳过或静音
- 默认只有 `sponsor`、`selfpromo`、`intro`、`outro` 为自动；`interaction`、`preview`、`filler`、`music_offtopic`、`padding`、`jumpscare` 默认关闭
- 自动静音 `mute` 片段，离开后恢复原来的静音状态；用户手动打开声音后，本次播放不再静音该片段
- 合并重叠 / 相邻片段，避免连续多次跳转或中途闪回声音
- 可设置 `skip` / `mute` 的最短时长；过短的片段会被忽略，但相邻短片段合并后的总跨度达标时仍会保留

### 服务器

- 默认按顺序尝试：
  1. `https://bsb.prts.cc`
  2. `https://bsb.mugendaimewtype.com`
- 主服务器返回 5xx、超时、网络错误或无效响应时自动切换到下一台
- 404 表示「该前缀没有片段」，是权威空结果，不再询问镜像
- 每台服务器单独记录失败冷却（30 秒起步，逐次递增），避免连续切视频时反复等待故障节点；设置里可一键清除
- 支持自定义多行服务器列表；旧版单服务器 `server` 设置在 `servers` 保持默认时继续生效

### 提示与快捷键

- 播放器内提示卡片，网页全屏 / 全屏时仍然可见；支持「完整 / 迷你 / 淡化」三种样式
- 操作提示默认停留 5 秒，可设为 0（常驻），倒计时条随停留时长变化
- 自动跳过可开启「提前 N 秒提示」，并可在提示里选择「本次不跳」
- 手动模式提供「跳过 / 本次不处理」按钮；`mute` 片段也可手动静音
- 默认 8 秒内按 `Alt+Z` 撤销最近一次跳过 / 静音；卡片显示期间也可点击「撤销」
- 注册 BE 快捷键动作，可在「快捷键」设置中重新绑定：
  - 撤销上一次：默认 `Alt+Z`
  - 立即跳过当前片段：默认 `Alt+S`
  - 开关静音：默认 `Alt+M`
- 提示音使用 WebAudio 现场生成，不引入外部音频资源，默认关闭

### 进度条标记

- 按类别着色；仅提示 / 手动模式使用更低透明度，自动模式更醒目
- 当前播放位置所在片段会高亮
- 鼠标悬停在标记上显示类别、动作、时间范围和当前模式
- 标记层不拦截进度条拖动

### UP 主片头

- 可在设置里添加 `mid=秒数` 形式的本地规则，例如 `123456=8`
- 命中当前视频 UP 主时，从 0 秒跳到指定秒数；规则只保存在本地，不会上传
- 每个视频只执行一次；播放器初始化把进度重置回 0 时，8 秒内允许重试
- 与社区 `intro` 片段重叠时取更远的结束位置

### 工程

- 内存缓存、并发请求合并、超时兜底、按服务器失败冷却
- 旧设置向后兼容：`enabledCategories` 继续生效，新的 `categoryModes` 显式覆盖它
- 服务器地址、类别模式、UP 主规则修改后，下次视频切换 / 重新加载时生效；其余设置即时生效

## 非目标

- 不破解大会员 / 付费内容，不绕过地区限制或风控
- 不提供独立浏览器扩展；所有功能都在 BE 组件内完成
- 不实现片段提交、投票、贡献统计、警告、账号身份或「收益」统计
- 不处理直播、移动端
- 不处理 `full` / `poi`；`exclusive_access`、`aigc` 等只支持完整视频标签的类别忽略
- 暂不做倍速、章节渲染、控制栏常驻按钮、状态挂件（列入 v0.4.0）

## 安装

在 Bilibili-Evolved 设置 → 功能库 → 链接添加填入：

```text
https://raw.githubusercontent.com/zhnsanso/bilibili-evolved-sponsor-skip/build/registry/dist/components/video/player/sponsor-skip.js
```

也可以使用 jsDelivr：

```text
https://cdn.jsdelivr.net/gh/zhnsanso/bilibili-evolved-sponsor-skip@build/registry/dist/components/video/player/sponsor-skip.js
```

`build` 分支已发布。本地调试也可以改用「本地浏览」选择构建产物：

```text
registry/dist/components/video/player/sponsor-skip.js
```

## 使用

1. 安装并启用「赞助片段跳过」。
2. 在设置中确认服务器列表；默认主 / 备服务器会自动故障转移。
3. 在「类别处理方式」表格里为每个类别选择模式；「恢复默认类别」可回到仅四个常用类别自动。
4. 按需设置最短片段时长、提前提示、提示样式 / 停留时间 / 提示音。
5. 如需跳过固定 UP 主的片头，在「UP 主片头跳过」里添加 mid 和秒数。
6. 自动处理后会显示播放器内卡片；卡片显示期间点击「撤销」，或 8 秒内按 `Alt+Z`，可恢复并让本次播放不再处理该片段。
7. 如需调整快捷键，在 BE 的「快捷键」设置里修改三个 `sponsorSkip*` 动作。

## 构建

需要本地克隆 Bilibili-Evolved 并安装依赖：

```powershell
git clone https://github.com/the1812/Bilibili-Evolved.git
cd Bilibili-Evolved
pnpm install
```

然后在本仓库运行：

```powershell
pnpm build
```

或直接使用 Node：

```powershell
node scripts/build.mjs
```

脚本会把 `src/` 同步到 Bilibili-Evolved 的组件目录，调用其 webpack 配置构建，并把产物复制到：

```text
registry/dist/components/video/player/sponsor-skip.js
```

如果 Bilibili-Evolved 不在 `../Bilibili-Evolved`，设置环境变量 `BE_DIR`。

当前源码仍由 Bilibili-Evolved commit `5015359`（`coreVersion` 2.12.0）构建，产物约 71 KiB（含设置面板的 Vue 组件）。

构建产物可以用 Node 冒烟测试验证：

```powershell
pnpm test
```

测试会加载构建产物，模拟多层服务器响应、视频元素和播放器事件，覆盖：fetch 失败转移、404 权威空结果、旧版服务器兼容、`monkey` 回退、类别模式、手动 / 提前提示、最短时长、UP 主片头、撤销、静音与手动取消静音、快捷键动作。

推送到 `main` 后，GitHub Actions 会按固定的 BE commit 自动重建并更新 `build` 分支；产物没有变化时跳过提交。

## 已知限制

- 直播与移动端不支持。
- 多 P 依赖服务端片段中的 `cid`；旧数据缺少 `cid` 时仍可能跨分 P 共用。
- 番剧 / 课程页依赖 BE 从播放器 manifest 补全 `aid`；补全前不会加载片段。
- 进度条标记依赖 bpx 播放器的 `.bpx-player-progress-wrap`；结构变化时只影响标记和悬浮提示，不影响跳过和静音。
- 播放器容器不可用时，提示会回退为普通 Toast，按钮会以文字形式列出，不能点击。
- UP 主片头依赖页面状态中的 `owner.mid` 或主播放器区域的 UP 主链接；两者都取不到时规则不生效。
- 「提前提示」和「提示停留 0 秒」以播放器内卡片为准；Toast 回退最长显示 8 秒。
- 只处理 `skip` 与 `mute`；`full` / `poi`、提交、投票和统计仍未实现。

## 隐私

请求只发送 BVID 的 SHA-256 前 4 位，不发送完整 BVID、Cookie、账号信息或观看记录。故障转移可能向列表中的多个服务器发送同一前缀；UP 主规则和失败冷却记录只保存在本地。片段数据来自第三方服务，可用性与准确性不作保证。

## 开发

协议、架构、生命周期与测试计划见 [docs/design.md](docs/design.md)，里程碑见 [docs/roadmap.md](docs/roadmap.md)。

## 许可与声明

MIT。本项目与 SponsorBlock、BilibiliSponsorBlock、哔哩哔哩均无隶属关系。
