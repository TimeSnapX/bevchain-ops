/** Audible chime, haptic vibration, and optional Notification alerts for GPS arrival & fatigue breaks. */

export function playChime(kind: 'arrival' | 'warn' | 'urgent' = 'arrival'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const freqs = kind === 'urgent' ? [880, 660, 880] : kind === 'warn' ? [587, 740] : [523, 659]
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = f
      const start = ctx.currentTime + idx * 0.16
      gain.gain.setValueAtTime(0.001, start)
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.15)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.16)
    })
  } catch {
    // Audio may be blocked until first user tap; ignore safely.
  }
}

export function vibrate(pattern: number | number[] = [180, 80, 180]): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern)
    }
  } catch {
    // Ignore on unsupported devices.
  }
}

export function sendBrowserNotification(title: string, body: string): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, icon: '/bevchain-ops/icon-192.png' })
    }
  } catch {
    // Ignore in environments without Notifications.
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported'
  if (Notification.permission === 'granted') return 'granted'
  try {
    return await Notification.requestPermission()
  } catch {
    return 'denied'
  }
}
