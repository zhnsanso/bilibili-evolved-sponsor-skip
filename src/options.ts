import { defineOptionsMetadata } from '@/components/define'
import {
  DEFAULT_ENABLED_CATEGORIES,
  DEFAULT_SERVER,
  DEFAULT_SERVERS_TEXT,
  NOTICE_DURATION,
} from './constants'
import type { NoticeStyle } from './types'

export type SponsorSkipOptions = {
  /** 兼容旧版单服务器设置; 新设置使用 servers */
  server: string
  /** 按顺序尝试的服务器列表, 每行或逗号分隔 */
  servers: string
  /** 旧版逗号分隔的启用类别; 与 categoryModes 合并 */
  enabledCategories: string
  /** `类别:模式` 形式的覆盖项 */
  categoryModes: string
  /** 跳过或静音后是否显示提示 */
  showNotice: boolean
  /** 片段开始前多少秒显示提前提示; 0 关闭 */
  advanceNoticeSeconds: number
  /** 操作提示停留秒数; 0 表示常驻 */
  noticeDuration: number
  /** 提示卡片样式 */
  noticeStyle: NoticeStyle
  /** 是否播放轻提示音 */
  noticeSound: boolean
  /** 用户主动跳转进片段时是否也自动处理 */
  aggressive: boolean
  /** 是否自动静音 mute 片段 */
  muteSegments: boolean
  /** skip 片段的最短时长, 低于该值不处理 */
  minSkipDuration: number
  /** mute 片段的最短时长, 低于该值不处理 */
  minMuteDuration: number
  /** `mid=秒数` 形式的本地 UP 主片头规则 */
  uploaderIntroRules: string
  /** 是否在进度条上标记片段位置 */
  showProgressMarkers: boolean
  /** 是否输出调试日志 */
  debug: boolean
}

export const defaultSponsorSkipOptions: SponsorSkipOptions = {
  server: DEFAULT_SERVER,
  servers: DEFAULT_SERVERS_TEXT,
  enabledCategories: DEFAULT_ENABLED_CATEGORIES.join(','),
  categoryModes: '',
  showNotice: true,
  advanceNoticeSeconds: 0,
  noticeDuration: NOTICE_DURATION / 1000,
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

export const sponsorSkipOptions = defineOptionsMetadata<SponsorSkipOptions>({
  server: {
    displayName: '旧版服务器地址',
    defaultValue: defaultSponsorSkipOptions.server,
    hidden: true,
  },
  servers: {
    displayName: '服务器列表（每行一个，按顺序尝试）',
    defaultValue: defaultSponsorSkipOptions.servers,
    multiline: true,
  },
  enabledCategories: {
    displayName: '启用的类别',
    defaultValue: defaultSponsorSkipOptions.enabledCategories,
    hidden: true,
  },
  categoryModes: {
    displayName: '类别处理方式',
    defaultValue: defaultSponsorSkipOptions.categoryModes,
    hidden: true,
  },
  showNotice: {
    displayName: '显示自动操作提示与撤销按钮（手动按钮始终显示）',
    defaultValue: defaultSponsorSkipOptions.showNotice,
  },
  advanceNoticeSeconds: {
    displayName: '提前提示秒数（0 关闭）',
    defaultValue: defaultSponsorSkipOptions.advanceNoticeSeconds,
    slider: {
      min: 0,
      max: 5,
      step: 0.5,
    },
  },
  noticeDuration: {
    displayName: '操作提示停留秒数（0 常驻）',
    defaultValue: defaultSponsorSkipOptions.noticeDuration,
    slider: {
      min: 0,
      max: 15,
      step: 1,
    },
  },
  noticeStyle: {
    displayName: '提示样式',
    defaultValue: defaultSponsorSkipOptions.noticeStyle,
    hidden: true,
  },
  noticeSound: {
    displayName: '播放轻提示音',
    defaultValue: defaultSponsorSkipOptions.noticeSound,
  },
  aggressive: {
    displayName: '主动跳转进片段时也处理',
    defaultValue: defaultSponsorSkipOptions.aggressive,
  },
  muteSegments: {
    displayName: '自动静音 mute 片段',
    defaultValue: defaultSponsorSkipOptions.muteSegments,
  },
  minSkipDuration: {
    displayName: 'skip 片段最短时长（秒）',
    defaultValue: defaultSponsorSkipOptions.minSkipDuration,
    slider: {
      min: 0,
      max: 30,
      step: 0.5,
    },
  },
  minMuteDuration: {
    displayName: 'mute 片段最短时长（秒）',
    defaultValue: defaultSponsorSkipOptions.minMuteDuration,
    slider: {
      min: 0,
      max: 30,
      step: 0.5,
    },
  },
  uploaderIntroRules: {
    displayName: 'UP 主片头跳过规则',
    defaultValue: defaultSponsorSkipOptions.uploaderIntroRules,
    hidden: true,
    multiline: true,
  },
  showProgressMarkers: {
    displayName: '在进度条上标记片段',
    defaultValue: defaultSponsorSkipOptions.showProgressMarkers,
  },
  debug: {
    displayName: '输出调试日志',
    defaultValue: defaultSponsorSkipOptions.debug,
  },
})
