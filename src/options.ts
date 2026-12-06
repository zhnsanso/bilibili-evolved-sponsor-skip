import { defineOptionsMetadata } from '@/components/define'
import { DEFAULT_ENABLED_CATEGORIES, DEFAULT_SERVER } from './constants'

export type SponsorSkipOptions = {
  /** 兼容 SponsorBlock API 的服务器根地址 */
  server: string
  /** 逗号分隔的启用类别 */
  enabledCategories: string
  /** 跳过或静音时是否显示提示 */
  showNotice: boolean
  /** 用户主动跳转进片段时是否也自动处理 */
  aggressive: boolean
  /** 是否自动静音 mute 片段 */
  muteSegments: boolean
  /** 是否在进度条上标记片段位置 */
  showProgressMarkers: boolean
  /** 是否输出调试日志 */
  debug: boolean
}

export const defaultSponsorSkipOptions: SponsorSkipOptions = {
  server: DEFAULT_SERVER,
  enabledCategories: DEFAULT_ENABLED_CATEGORIES.join(','),
  showNotice: true,
  aggressive: false,
  muteSegments: true,
  showProgressMarkers: true,
  debug: false,
}

export const sponsorSkipOptions = defineOptionsMetadata<SponsorSkipOptions>({
  server: {
    displayName: '服务器地址',
    defaultValue: defaultSponsorSkipOptions.server,
  },
  enabledCategories: {
    displayName: '启用的类别 (逗号分隔)',
    defaultValue: defaultSponsorSkipOptions.enabledCategories,
  },
  showNotice: {
    displayName: '显示操作提示',
    defaultValue: defaultSponsorSkipOptions.showNotice,
  },
  aggressive: {
    displayName: '主动跳转进片段时也处理',
    defaultValue: defaultSponsorSkipOptions.aggressive,
  },
  muteSegments: {
    displayName: '自动静音 mute 片段',
    defaultValue: defaultSponsorSkipOptions.muteSegments,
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
