export type SponsorActionType = 'skip' | 'mute' | 'full' | 'poi'

/** 单个类别在当前组件中的处理方式 */
export type CategoryMode = 'off' | 'overlay' | 'manual' | 'auto'

/** 提示卡片的视觉密度 */
export type NoticeStyle = 'full' | 'mini' | 'faded'

/** 片段来源; 本地 UP 主规则不依赖社区数据 */
export type SegmentSource = 'community' | 'uploader'

/** 经过校验、可直接用于播放调度的片段 */
export interface SponsorSegment {
  /** 服务端 UUID, 缺失时使用本地生成的稳定 ID */
  uuid: string
  /** 起始时间, 单位秒 */
  start: number
  /** 结束时间, 单位秒 */
  end: number
  /** SponsorBlock 类别, 例如 sponsor / selfpromo / intro */
  category: string
  /** 片段动作类型 */
  actionType: SponsorActionType
  /** 服务端记录的分 P cid, 旧数据可能缺失 */
  cid?: string
  /** 社区片段或本地 UP 主规则 */
  source?: SegmentSource
}

/** `/api/skipSegments/:prefix` 返回数组中的单个视频分组 */
export interface SponsorSegmentGroup {
  videoID: string
  segments: unknown[]
}

/** 本地维护的 UP 主片头规则 */
export interface UploaderIntroRule {
  mid: string
  seconds: number
}
