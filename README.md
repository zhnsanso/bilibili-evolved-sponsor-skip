# bilibili-evolved-sponsor-skip

[![build](https://github.com/zhnsanso/bilibili-evolved-sponsor-skip/actions/workflows/build.yml/badge.svg)](https://github.com/zhnsanso/bilibili-evolved-sponsor-skip/actions/workflows/build.yml)

非官方 [Bilibili-Evolved](https://github.com/the1812/Bilibili-Evolved) 组件：从兼容 SponsorBlock API 的服务获取 B 站视频的社区标注片段，在自然播放进入启用的片段时自动跳过或静音。

> 当前状态：**0.2.0 已发布**，Node 冒烟测试、GitHub Actions 构建和功能库在线实测通过。普通视频的自动跳过、撤销、静音、播放器卡片和进度条标记已验证；`av` / 番剧 / 连播页仍建议单独确认。

## 功能

- 通过播放器回调的 `aid` 计算 BVID，覆盖普通视频、`av` 页面、番剧 `ep` / `ss`、稍后再看 / 收藏夹 / UP 连播和多 P 切换
- 自动跳过 `sponsor`、`selfpromo`、`intro`、`outro` 等启用的 `skip` 片段
- 自动静音 `mute` 片段，离开后恢复原来的静音状态；用户手动打开声音后，本次播放不再静音该片段
- 播放器内提示卡片，带倒计时和「撤销」按钮；网页全屏 / 全屏时仍然可见
- 8 秒内按 `Alt+Z` 撤销最近一次跳过 / 静音；卡片显示期间也可点击撤销
- 进度条片段标记，按类别着色，不阻挡拖动
- 合并重叠片段，避免连续多次跳转
- 可配置服务器地址、启用类别、提示、主动跳转策略、静音和进度条标记
- 内存缓存、并发请求合并、超时兜底、失败重试与 30 秒失败冷却

## 非目标

- 不破解大会员/付费内容，不绕过地区限制或风控
- 不移植原扩展的 background / options / popup 架构
- 不处理直播、移动端
- 暂不支持 `full` / `poi` 动作、片段提交、投票、贡献统计、DeArrow / 章节
- 当前不做控制栏常驻按钮和类别复选框 UI；类别仍用逗号分隔字符串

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
2. 在组件设置中确认服务器地址，默认 `https://bsb.prts.cc`。
3. 按需修改启用类别，默认 `sponsor,selfpromo,intro,outro`。
4. 自动跳过或静音后会显示播放器内卡片（5 秒）；卡片显示期间点击「撤销」，或 8 秒内按 `Alt+Z`，可恢复并让本次播放不再处理该片段。
5. 提示、类别、静音、进度条标记和主动跳转设置即时生效；服务器地址修改后重新进入视频或开关组件生效。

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

当前产物由 Bilibili-Evolved commit `5015359`（`coreVersion` 2.12.0）构建，大小约 34.0 KiB。

构建产物可以用 Node 冒烟测试验证：

```powershell
pnpm test
```

测试会加载构建产物并模拟 `videoChange`、视频元素、片段响应和 HTTP 请求，覆盖自然跳过、重叠合并、cid 过滤、禁用类别、主动 seek、撤销、aid 转 BVID、番剧页面回退、静音与手动取消静音。

推送到 `main` 后，GitHub Actions 会按固定的 BE commit 自动重建并更新 `build` 分支；产物没有变化时跳过提交。

## 已知限制

- 直播与移动端不支持。
- 多 P 依赖服务端片段中的 `cid`；旧数据缺少 `cid` 时仍可能跨分 P 共用。
- 番剧 / 课程页依赖 BE 从播放器 manifest 补全 `aid`；补全前不会加载片段。
- 进度条标记依赖 bpx 播放器的 `.bpx-player-progress-wrap`；结构变化时只影响标记，不影响跳过和静音。
- 播放器容器不可用时，提示会回退为普通 Toast。
- 只处理 `skip` 与 `mute`；`full` / `poi`、提交、投票和统计仍未实现。

## 隐私

请求只发送 BVID 的 SHA-256 前 4 位，不发送完整 BVID、Cookie、账号信息或观看记录。片段数据来自第三方服务，可用性与准确性不作保证。

## 开发

协议、架构、生命周期与测试计划见 [docs/design.md](docs/design.md)，里程碑见 [docs/roadmap.md](docs/roadmap.md)。

## 许可与声明

MIT。本项目与 SponsorBlock、BilibiliSponsorBlock、哔哩哔哩均无隶属关系。
