# bilibili-evolved-sponsor-skip

非官方 [Bilibili-Evolved](https://github.com/the1812/Bilibili-Evolved) 组件：从 SponsorBlock 兼容服务获取 B 站视频的赞助/广告等片段标记，并在播放时自动跳过。

> 当前状态：**构想/设计阶段**，尚未实现。仓库暂时只有设计文档。

## 目标

- 自用优先：通过功能库「链接添加」安装，公开仓库负责分发与自动更新。
- 源码从第一天起按 Bilibili-Evolved 组件规范组织，未来可以整理成 PR。
- 不复制 GPL-3.0 的 BilibiliSponsorBlock/plugin 代码，保持 MIT 许可。

## 计划功能

首版（MVP）：

- 普通视频页按 BVID 获取片段
- 自动跳过 `sponsor` 等类别的 `skip` 片段
- 设置：服务器地址、启用类别、提示开关
- 跳过提示与撤销
- 请求缓存与失败降级

后续：

- 进度条片段标记与撤销按钮
- 番剧、多 P、静音片段、完整视频标签
- 类别复选框设置页

## 非目标

- 不破解大会员/付费内容，不绕过地区限制或风控
- 不移植原扩展的 background/options/popup 架构
- 首版不支持直播、移动端、番剧与多 P（后续评估）

## 安装（待实现）

构建产物会发布到 `build` 分支：

```text
https://raw.githubusercontent.com/<owner>/bilibili-evolved-sponsor-skip/build/registry/dist/components/video/player/sponsor-skip.js
```

## 开发

协议、架构、生命周期与测试计划见 [docs/design.md](docs/design.md)，里程碑见 [docs/roadmap.md](docs/roadmap.md)。

## 许可与声明

MIT。本项目与 SponsorBlock、BilibiliSponsorBlock、哔哩哔哩均无隶属关系。片段数据来自第三方服务，可用性与准确性不作保证。
