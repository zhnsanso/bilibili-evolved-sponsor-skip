<template>
  <div class="sponsor-skip-extra">
    <div class="sponsor-skip-extra-section">
      <div class="sponsor-skip-extra-title">类别处理方式</div>
      <div class="sponsor-skip-extra-hint">
        「仅提示」只在播放器内显示片段信息；「手动」显示跳过 / 静音按钮；「自动」直接处理。
        修改后立即生效。
      </div>
      <table class="sponsor-skip-extra-table">
        <thead>
          <tr>
            <th>类别</th>
            <th>处理方式</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="category in categories" :key="category.name">
            <td>{{ category.label }}</td>
            <td>
              <select :value="modes[category.name]" @change="setMode(category.name, $event)">
                <option value="off">关闭</option>
                <option value="overlay">仅提示</option>
                <option value="manual">手动</option>
                <option value="auto">自动</option>
              </select>
            </td>
          </tr>
        </tbody>
      </table>
      <div class="sponsor-skip-extra-actions">
        <button type="button" class="sponsor-skip-extra-button" @click="resetCategories">
          恢复默认类别
        </button>
      </div>
    </div>

    <div class="sponsor-skip-extra-section">
      <div class="sponsor-skip-extra-title">UP 主片头跳过</div>
      <div class="sponsor-skip-extra-hint">
        填写 UP 主的 mid 和要跳过的秒数，多个规则可分别添加。规则只保存在本地，不会上传；
        每个视频只执行一次，播放器初始化重置进度时会在 8 秒内重试。
      </div>
      <table class="sponsor-skip-extra-table">
        <thead>
          <tr>
            <th>UP 主 mid</th>
            <th>跳过秒数</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="(rule, index) in rules" :key="index">
            <td>
              <input
                v-model="rule.mid"
                type="text"
                inputmode="numeric"
                placeholder="例如 123456"
                @input="commitRules"
              />
            </td>
            <td>
              <input
                v-model.number="rule.seconds"
                type="number"
                min="1"
                max="300"
                @input="commitRules"
              />
            </td>
            <td>
              <button type="button" class="sponsor-skip-extra-button" @click="removeRule(index)">
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <div class="sponsor-skip-extra-actions">
        <button type="button" class="sponsor-skip-extra-button" @click="addRule">添加规则</button>
      </div>
    </div>

    <div class="sponsor-skip-extra-section">
      <div class="sponsor-skip-extra-title">提示样式</div>
      <div class="sponsor-skip-extra-row">
        <select :value="noticeStyle" @change="setNoticeStyle">
          <option v-for="option in noticeStyleOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </div>
    </div>

    <div class="sponsor-skip-extra-section">
      <div class="sponsor-skip-extra-title">服务器状态</div>
      <div class="sponsor-skip-extra-hint">
        请求失败会按节点记录冷却时间，避免连续切换视频时反复等待故障服务器。
      </div>
      <div class="sponsor-skip-extra-actions">
        <button type="button" class="sponsor-skip-extra-button" @click="resetServerHealth">
          {{ healthReset ? '已清除' : '清除失败冷却' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
import { getComponentSettings } from '@/core/settings'
import { clearServerHealth } from './server-health'
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  DEFAULT_ENABLED_CATEGORIES,
  MAX_UPLOADER_INTRO,
  NOTICE_STYLE_LABELS,
} from './constants'
import type { SponsorSkipOptions } from './options'
import type { CategoryMode, NoticeStyle } from './types'
import { parseCategoryModes, parseUploaderRules } from './utils'

interface RuleRow {
  mid: string
  seconds: number
}

const settings = getComponentSettings<SponsorSkipOptions>('sponsorSkip')

export default Vue.extend({
  data() {
    const parsed = parseCategoryModes(
      settings.options.enabledCategories,
      settings.options.categoryModes,
    )
    const modes: Record<string, CategoryMode> = {}
    for (const name of CATEGORY_ORDER) {
      modes[name] = parsed.get(name) ?? 'off'
    }
    const rules: RuleRow[] = parseUploaderRules(settings.options.uploaderIntroRules).map(rule => ({
      mid: rule.mid,
      seconds: rule.seconds,
    }))
    return {
      categories: CATEGORY_ORDER.map(name => ({
        name,
        label: CATEGORY_LABELS[name] ?? name,
      })),
      modes,
      rules,
      noticeStyle: settings.options.noticeStyle,
      noticeStyleOptions: Object.entries(NOTICE_STYLE_LABELS).map(([value, label]) => ({
        value,
        label,
      })),
      healthReset: false,
    }
  },
  methods: {
    setMode(name: string, event: Event) {
      const mode = (event.target as HTMLSelectElement).value as CategoryMode
      this.modes[name] = mode
      this.commitModes()
    },
    commitModes() {
      const enabled: string[] = []
      const overrides: string[] = []
      for (const name of CATEGORY_ORDER) {
        const mode = this.modes[name] ?? 'off'
        if (mode !== 'off') {
          enabled.push(name)
        }
        overrides.push(`${name}:${mode}`)
      }
      settings.options.enabledCategories = enabled.join(',')
      settings.options.categoryModes = overrides.join(',')
    },
    resetCategories() {
      for (const name of CATEGORY_ORDER) {
        this.modes[name] = 'off'
      }
      for (const name of DEFAULT_ENABLED_CATEGORIES) {
        if (name in this.modes) {
          this.modes[name] = 'auto'
        }
      }
      this.commitModes()
    },
    addRule() {
      this.rules.push({ mid: '', seconds: 10 })
    },
    removeRule(index: number) {
      this.rules.splice(index, 1)
      this.commitRules()
    },
    commitRules() {
      const valid = new Map<string, number>()
      for (const rule of this.rules) {
        const mid = String(rule.mid).trim()
        const seconds = Math.floor(Number(rule.seconds))
        if (!/^[1-9]\d*$/.test(mid) || !Number.isFinite(seconds) || seconds < 1) {
          continue
        }
        valid.set(mid, Math.min(MAX_UPLOADER_INTRO, Math.max(valid.get(mid) ?? 0, seconds)))
      }
      settings.options.uploaderIntroRules = Array.from(
        valid,
        ([mid, seconds]) => `${mid}=${seconds}`,
      ).join('\n')
    },
    setNoticeStyle(event: Event) {
      const value = (event.target as HTMLSelectElement).value as NoticeStyle
      this.noticeStyle = value
      settings.options.noticeStyle = value
    },
    resetServerHealth() {
      clearServerHealth()
      this.healthReset = true
      window.setTimeout(() => {
        this.healthReset = false
      }, 2500)
    },
  },
})
</script>

<style lang="scss" scoped>
.sponsor-skip-extra {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 6px 0 10px;
}

.sponsor-skip-extra-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sponsor-skip-extra-title {
  font-size: 14px;
  font-weight: bold;
  color: var(--be-color-text-title, #222);
}

.sponsor-skip-extra-hint {
  font-size: 12px;
  line-height: 1.5;
  opacity: 0.75;
}

.sponsor-skip-extra-table {
  width: 100%;
  border-collapse: collapse;

  th,
  td {
    padding: 4px 8px;
    border-bottom: 1px solid var(--be-color-card-border, #ddd);
    font-size: 13px;
    text-align: left;
  }

  th {
    font-weight: normal;
    opacity: 0.7;
  }

  td:last-child,
  th:last-child {
    width: 1%;
    white-space: nowrap;
  }
}

.sponsor-skip-extra-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sponsor-skip-extra-actions {
  display: flex;
  justify-content: flex-end;
}

select,
input {
  box-sizing: border-box;
  min-width: 96px;
  padding: 3px 6px;
  border: 1px solid var(--be-color-card-border, #ccc);
  border-radius: 4px;
  background: var(--be-color-panel-bg, #fff);
  color: var(--be-color-text-title, #222);
  font-size: 13px;
}

input[type='number'] {
  width: 84px;
}

.sponsor-skip-extra-button {
  padding: 3px 10px;
  border: 1px solid var(--be-color-card-border, #ccc);
  border-radius: 4px;
  background: transparent;
  color: var(--be-color-text-title, #222);
  font-size: 12px;
  cursor: pointer;

  &:hover {
    border-color: #00aeec;
    color: #00aeec;
  }
}
</style>
