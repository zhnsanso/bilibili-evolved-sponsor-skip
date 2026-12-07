import { defineComponentMetadata } from '@/components/define'
import { getComponentSettings } from '@/core/settings'
import { playerUrls } from '@/core/utils/urls'
import type { KeyBindingAction } from '../../../utils/keymap/bindings'
import { sponsorSkipOptions, type SponsorSkipOptions } from './options'
import { SponsorSkipper } from './scheduler'

let skipper: SponsorSkipper | null = null

const start = (options: SponsorSkipOptions) => {
  skipper?.dispose()
  skipper = new SponsorSkipper(options)
  skipper.start()
}

const stop = () => {
  skipper?.dispose()
  skipper = null
}

export const component = defineComponentMetadata({
  name: 'sponsorSkip',
  displayName: '赞助片段跳过',
  author: {
    name: 'ZhnSansO',
    link: 'https://github.com/ZhnSansO',
  },
  tags: [componentsTags.video],
  urlInclude: playerUrls,
  options: sponsorSkipOptions,
  extraOptions: () => import('./ExtraOptions.vue').then(module => module.default),
  instantStyles: [{ name: 'sponsorSkip', style: () => import('./sponsor-skip.scss') }],
  entry: ({ settings }) => start(settings.options),
  reload: () => start(getComponentSettings<SponsorSkipOptions>('sponsorSkip').options),
  unload: stop,
  plugin: {
    displayName: '赞助片段跳过 - 快捷键',
    setup: ({ addData }) => {
      addData('keymap.actions', (actions: Record<string, KeyBindingAction>) => {
        actions.sponsorSkipUndo = {
          displayName: '赞助片段跳过: 撤销上一次',
          run: () => skipper?.undoLast() ?? false,
        }
        actions.sponsorSkipCurrent = {
          displayName: '赞助片段跳过: 立即跳过当前片段',
          run: () => skipper?.skipCurrent() ?? false,
        }
        actions.sponsorSkipToggleMute = {
          displayName: '赞助片段跳过: 开关静音',
          run: () => skipper?.toggleMute() ?? false,
        }
      })
      addData('keymap.presets', (presetBase: Record<string, string>) => {
        presetBase.sponsorSkipUndo = 'alt z'
        presetBase.sponsorSkipCurrent = 'alt s'
        presetBase.sponsorSkipToggleMute = 'alt m'
      })
    },
  },
})
