import { defineComponentMetadata } from '@/components/define'
import { getComponentSettings } from '@/core/settings'
import { playerUrls } from '@/core/utils/urls'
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
  instantStyles: [{ name: 'sponsorSkip', style: () => import('./sponsor-skip.scss') }],
  entry: ({ settings }) => start(settings.options),
  reload: () => start(getComponentSettings<SponsorSkipOptions>('sponsorSkip').options),
  unload: stop,
})
