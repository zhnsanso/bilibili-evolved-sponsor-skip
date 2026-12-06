export type SponsorActionType = 'skip' | 'mute' | 'full' | 'poi'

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
}

/** `/api/skipSegments/:prefix` 返回数组中的单个视频分组 */
export interface SponsorSegmentGroup {
  videoID: string
  segments: unknown[]
}
