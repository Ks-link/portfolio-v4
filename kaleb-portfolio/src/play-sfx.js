const STORAGE_KEY = 'playMuted'

const readMuted = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const writeMuted = (muted) => {
  try {
    localStorage.setItem(STORAGE_KEY, muted ? '1' : '0')
  } catch {
    /* private mode */
  }
}

export const createPlaySfx = () => {
  let muted = readMuted()
  let ac = null
  let master = null
  const last = {}

  const context = () => {
    if (ac) return ac
    const Ctor = window.AudioContext || window.webkitAudioContext
    if (!Ctor) return null
    try {
      ac = new Ctor()
      master = ac.createGain()
      master.gain.value = muted ? 0 : 1
      const filter = ac.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 2200
      filter.Q.value = 0.6
      master.connect(filter)
      filter.connect(ac.destination)
    } catch {
      ac = null
      master = null
    }
    return ac
  }

  const unlock = () => {
    if (muted) return
    const ctx = context()
    if (ctx && ctx.state === 'suspended') void ctx.resume()
  }

  const allow = (key, gap) => {
    if (muted) return false
    const now = performance.now()
    if (now - (last[key] || 0) < gap) return false
    last[key] = now
    return true
  }

  const voice = ({ freq, dur, peak, to }) => {
    if (muted) return
    const ctx = context()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const attack = Math.min(0.012, dur * 0.28)
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, t)
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(peak, t + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(gain)
    gain.connect(master)
    osc.start(t)
    osc.stop(t + dur + 0.02)
  }

  return {
    get muted() {
      return muted
    },
    setMuted(next) {
      muted = !!next
      writeMuted(muted)
      if (!muted) unlock()
      if (!master || !ac) return
      const t = ac.currentTime
      master.gain.cancelScheduledValues(t)
      master.gain.setValueAtTime(muted ? 0 : 1, t)
    },
    unlock,
    eat(mass) {
      if (!allow('eat', 130)) return
      const growth = Math.log2(Math.max(mass, 1) / 42)
      const lifted = Math.min(2.2, Math.max(0, growth))
      voice({ freq: 560 + lifted * 80, dur: 0.05, peak: 0.055 })
    },
    kill() {
      if (!allow('kill', 110)) return
      voice({ freq: 494, dur: 0.13, peak: 0.07 })
      voice({ freq: 740, dur: 0.11, peak: 0.032 })
    },
    die() {
      if (muted) return
      voice({ freq: 340, to: 110, dur: 0.24, peak: 0.08 })
    },
    shoot() {
      if (muted) return
      voice({ freq: 420, to: 210, dur: 0.06, peak: 0.06 })
    },
    boost() {
      if (!allow('boost', 190)) return
      voice({ freq: 510, dur: 0.032, peak: 0.028 })
    },
  }
}
