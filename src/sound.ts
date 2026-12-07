let context: AudioContext | null = null

/**
 * 用 WebAudio 生成一个很短的提示音, 不引入外部音频资源.
 *
 * 浏览器的自动播放策略可能让 AudioContext 处于 suspended;
 * 这里只尝试恢复, 失败时静默, 不影响跳过流程.
 */
export const playNoticeSound = () => {
  if (typeof window === 'undefined') {
    return
  }
  const constructor = (window as any).AudioContext ?? (window as any).webkitAudioContext ?? null
  if (!constructor) {
    return
  }
  try {
    context ??= new constructor()
    if (context.state === 'suspended') {
      context.resume().catch(() => undefined)
    }
    const now = context.currentTime
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(880, now)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12)
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start(now)
    oscillator.stop(now + 0.13)
    oscillator.onended = () => {
      oscillator.disconnect()
      gain.disconnect()
    }
  } catch {
    // 自动播放限制或音频设备不可用时忽略
  }
}
