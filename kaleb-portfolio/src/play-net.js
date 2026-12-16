import { signInAnonymously } from 'firebase/auth'
import {
  onDisconnect,
  onValue,
  ref,
  runTransaction,
  serverTimestamp,
  set,
  update,
} from 'firebase/database'
import { auth, rtdb } from './firebase.js'

export const EXTRA_SLOT = 0
export const AI_COUNT = 11
export const SLOT_COUNT = 12
export const MAX_HUMANS = 12
export const HOST_STALE_MS = 30000
export const HEARTBEAT_MS = 2000
export const PRESENCE_STALE_MS = 30000

const ROOT = 'play/global'
const CLIENT_KEY = 'kaleb-play-client'

const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36))
    .join('')
    .slice(0, 8)

export const playClientId = (authUid) => {
  const prefix = authUid ? `${authUid}_` : 'local-'
  try {
    const existing = sessionStorage.getItem(CLIENT_KEY)
    if (existing && existing.startsWith(prefix)) return existing
    const next = `${prefix}${randomId()}`
    sessionStorage.setItem(CLIENT_KEY, next)
    return next
  } catch {
    return `${prefix}${randomId()}`
  }
}

export const defaultSlots = () => {
  const slots = { [EXTRA_SLOT]: { kind: 'empty' } }
  for (let i = 1; i <= AI_COUNT; i++) slots[i] = { kind: 'ai' }
  return slots
}

export const humanCount = (slots) => {
  if (!slots) return 0
  let n = 0
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (slots[i]?.kind === 'human') n += 1
  }
  return n
}

export const slotOfUid = (slots, uid) => {
  if (!slots || !uid) return -1
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (slots[i]?.kind === 'human' && slots[i].uid === uid) return i
  }
  return -1
}

const bytesToB64 = (bytes) => {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

const b64ToBytes = (b64) => {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

export const packFood = (food) => {
  const n = food.length
  const buf = new Uint8Array(n * 5)
  const view = new DataView(buf.buffer)
  for (let i = 0; i < n; i++) {
    const o = i * 5
    view.setUint16(o, Math.max(0, Math.min(65535, Math.round(food[i].x))), true)
    view.setUint16(o + 2, Math.max(0, Math.min(65535, Math.round(food[i].y))), true)
    buf[o + 4] = food[i].ci ?? 0
  }
  return { n, p: bytesToB64(buf) }
}

const asList = (value) => {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  return Object.keys(value)
    .filter((key) => Number.isInteger(Number(key)) && Number(key) >= 0)
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => value[key])
}

const warnWrite = (label) => (err) => {
  console.warn(`play-net ${label}`, err)
}

export const presenceRowIsLive = (row, now = Date.now()) => {
  if (!row || typeof row.at !== 'number') return false
  return now - row.at < PRESENCE_STALE_MS
}

export const livePresenceMap = (map, now = Date.now()) => {
  const live = {}
  for (const [id, row] of Object.entries(map || {})) {
    if (!presenceRowIsLive(row, now)) continue
    live[id] = row
  }
  return live
}

export const unpackFood = (packed, palette) => {
  if (!packed?.p || !packed.n) return []
  const buf = b64ToBytes(packed.p)
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const next = []
  const n = Math.min(packed.n, Math.floor(buf.length / 5))
  for (let i = 0; i < n; i++) {
    const o = i * 5
    const ci = buf[o + 4] % palette.length
    next.push({
      x: view.getUint16(o, true),
      y: view.getUint16(o + 2, true),
      mass: 1.15,
      phase: (i * 1.618) % (Math.PI * 2),
      color: palette[ci],
      ci,
    })
  }
  return next
}

export const packCells = (cells) =>
  cells.map((c) => [
    Math.round(c.x * 10) / 10,
    Math.round(c.y * 10) / 10,
    Math.round(c.vx * 10) / 10,
    Math.round(c.vy * 10) / 10,
    Math.round(c.mass * 10) / 10,
    c.owner,
    c.color,
    Math.round(c.mergeAt * 100) / 100,
    Math.round((c.stretch || 0) * 100) / 100,
    Math.round((c.angle || 0) * 100) / 100,
    c.merging ? 1 : 0,
    c.id ?? null,
  ])

export const unpackCells = (packed) => {
  const rows = asList(packed)
  return rows
    .map((row) => {
      const cell = asList(row)
      if (cell.length < 7) return null
      return {
        x: cell[0],
        y: cell[1],
        vx: cell[2],
        vy: cell[3],
        mass: cell[4],
        owner: Number(cell[5]),
        color: cell[6],
        mergeAt: cell[7],
        stretch: cell[8],
        angle: cell[9],
        merging: !!cell[10],
        id: cell[11],
        phase: 0,
        wobble: 1,
      }
    })
    .filter(Boolean)
}

export const pickClaimSlot = (current, uid, preferredSlot = -1) => {
  const slots = current ? { ...current } : defaultSlots()
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (!slots[i]) slots[i] = i === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' }
  }
  const existing = slotOfUid(slots, uid)
  if (existing >= 0) return { slots, slot: existing }
  if (humanCount(slots) >= MAX_HUMANS) return { full: true, slots }
  const take = (slot) => {
    slots[slot] = { kind: 'human', uid, at: Date.now() }
    return { slots, slot }
  }
  const preferred = Number(preferredSlot)
  if (
    Number.isInteger(preferred) &&
    preferred >= 0 &&
    preferred < SLOT_COUNT &&
    slots[preferred]?.kind !== 'human'
  ) {
    return take(preferred)
  }
  if (slots[EXTRA_SLOT]?.kind !== 'human') return take(EXTRA_SLOT)
  const ai = []
  for (let i = 1; i <= AI_COUNT; i++) {
    if (slots[i]?.kind === 'ai') ai.push(i)
  }
  if (!ai.length) return { full: true, slots }
  const slot = ai[Math.floor(Math.random() * ai.length)]
  return take(slot)
}

const HOST_KEY = 'kaleb-play-host'
const SLOTS_KEY = 'kaleb-play-slots'
const CHANNEL = 'kaleb-play-global'

const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

const connectLocal = (handlers) => {
  const uid = playClientId()
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null
  let slots = readJson(SLOTS_KEY, defaultSlots())
  let hostNow = false
  let hostKnown = false
  let claimedSlot = -1
  let playing = false
  let playLife = 0
  let closed = false
  const presence = {}
  const inputs = {}

  const broadcast = (msg) => {
    try {
      channel?.postMessage(msg)
    } catch {
      /* ignore */
    }
  }

  const setHost = (next) => {
    if (next === hostNow && hostKnown) return
    hostNow = next
    hostKnown = true
    handlers.onHostChange?.(hostNow)
  }

  const elect = () => {
    const host = readJson(HOST_KEY, null)
    const stale = !host?.uid || Date.now() - (host.at || 0) >= HOST_STALE_MS
    if (!stale && host.uid !== uid) {
      setHost(false)
      return
    }
    if (stale && host?.uid !== uid) {
      const keep = claimedSlot >= 0 || humanCount(slots) > 0
      if (!keep) {
        slots = defaultSlots()
        try {
          localStorage.setItem(SLOTS_KEY, JSON.stringify(slots))
        } catch {
          /* ignore */
        }
        handlers.onSlots?.(slots)
      }
    }
    localStorage.setItem(HOST_KEY, JSON.stringify({ uid, at: Date.now() }))
    window.setTimeout(() => {
      if (closed) return
      const confirm = readJson(HOST_KEY, null)
      setHost(confirm?.uid === uid)
    }, 16)
  }

  const applySlots = (next) => {
    slots = next
    try {
      localStorage.setItem(SLOTS_KEY, JSON.stringify(slots))
    } catch {
      /* ignore */
    }
    handlers.onSlots?.(slots)
    broadcast({ type: 'slots', slots })
  }

  const onMessage = (event) => {
    const msg = event.data
    if (closed || !msg || (msg.uid === uid && msg.type !== 'claim-result')) return
    if (msg.type === 'hello' && hostNow) {
      broadcast({ type: 'slots', slots })
      return
    }
    if (msg.type === 'host') {
      if (msg.uid !== uid && Date.now() - (msg.at || 0) < HOST_STALE_MS) setHost(false)
      return
    }
    if (msg.type === 'slots') {
      slots = msg.slots || defaultSlots()
      handlers.onSlots?.(slots)
      return
    }
    if (msg.type === 'cells' && !hostNow) {
      handlers.onCells?.(msg.payload)
      return
    }
    if (msg.type === 'food' && !hostNow) {
      handlers.onFood?.(msg.payload)
      return
    }
    if (msg.type === 'inputs' && hostNow) {
      inputs[msg.uid] = msg.input
      handlers.onInputs?.({ ...inputs })
      return
    }
    if (msg.type === 'presence') {
      presence[msg.uid] = msg.presence
      handlers.onPresence?.(livePresenceMap(presence))
      return
    }
    if (msg.type === 'claim' && hostNow) {
      const result = pickClaimSlot(slots, msg.uid, msg.preferredSlot)
      if (result.full) {
        broadcast({ type: 'claim-result', uid: msg.uid, full: true })
        return
      }
      applySlots(result.slots)
      broadcast({ type: 'claim-result', uid: msg.uid, slot: result.slot })
      return
    }
    if (msg.type === 'release' && hostNow) {
      const slot = slotOfUid(slots, msg.uid)
      if (slot < 0) return
      const next = { ...slots }
      next[slot] = slot === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' }
      applySlots(next)
    }
  }

  channel?.addEventListener('message', onMessage)
  elect()
  handlers.onSlots?.(slots)
  broadcast({ type: 'hello', uid })

  const beat = window.setInterval(() => {
    if (closed) return
    presence[uid] = { at: Date.now(), playing, slot: claimedSlot >= 0 ? claimedSlot : null, life: playLife }
    broadcast({ type: 'presence', uid, presence: presence[uid] })
    handlers.onPresence?.(livePresenceMap(presence))
    if (hostNow) {
      localStorage.setItem(HOST_KEY, JSON.stringify({ uid, at: Date.now() }))
      broadcast({ type: 'host', uid, at: Date.now() })
    } else {
      const host = readJson(HOST_KEY, null)
      if (!host?.uid || Date.now() - (host.at || 0) >= HOST_STALE_MS) elect()
    }
  }, HEARTBEAT_MS)

  return {
    uid,
    isHost: () => hostNow,
    getSlots: () => slots,
    async claimSlot(preferredSlot = -1) {
      if (hostNow || !channel) {
        const result = pickClaimSlot(slots, uid, preferredSlot)
        if (result.full) return { full: true }
        claimedSlot = result.slot
        applySlots(result.slots)
        return { slot: result.slot }
      }
      return new Promise((resolve) => {
        const timer = window.setTimeout(() => resolve({ full: true }), 2500)
        const onResult = (event) => {
          const msg = event.data
          if (msg?.type !== 'claim-result' || msg.uid !== uid) return
          window.clearTimeout(timer)
          channel.removeEventListener('message', onResult)
          if (msg.full) resolve({ full: true })
          else {
            claimedSlot = msg.slot
            resolve({ slot: msg.slot })
          }
        }
        channel.addEventListener('message', onResult)
        broadcast({ type: 'claim', uid, preferredSlot })
      })
    },
    async releaseSlot() {
      if (claimedSlot < 0) return
      claimedSlot = -1
      playing = false
      if (hostNow || !channel) {
        const slot = slotOfUid(slots, uid)
        if (slot < 0) return
        const next = { ...slots }
        next[slot] = slot === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' }
        applySlots(next)
        return
      }
      broadcast({ type: 'release', uid })
    },
    writeInput(input) {
      if (hostNow) {
        inputs[uid] = input
        handlers.onInputs?.({ ...inputs })
        return
      }
      broadcast({ type: 'inputs', uid, input })
    },
    writePresence(next) {
      playing = !!next.playing
      if (typeof next.life === 'number') playLife = next.life
      if (Number.isInteger(Number(next.slot)) && Number(next.slot) >= 0) {
        claimedSlot = Number(next.slot)
      }
      presence[uid] = { at: Date.now(), playing, slot: claimedSlot >= 0 ? claimedSlot : null, life: playLife }
      broadcast({ type: 'presence', uid, presence: presence[uid] })
      handlers.onPresence?.(livePresenceMap(presence))
    },
    publishCells(payload) {
      if (!hostNow) return
      broadcast({ type: 'cells', uid, payload })
    },
    publishFood(payload) {
      if (!hostNow) return
      broadcast({ type: 'food', uid, payload })
    },
    writeSlots(next) {
      if (!hostNow) return
      applySlots(next)
    },
    disconnect() {
      if (closed) return
      closed = true
      window.clearInterval(beat)
      channel?.removeEventListener('message', onMessage)
      if (claimedSlot >= 0) {
        if (hostNow) {
          const slot = slotOfUid(slots, uid)
          if (slot >= 0) {
            const next = { ...slots }
            next[slot] = slot === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' }
            applySlots(next)
          }
        } else {
          broadcast({ type: 'release', uid })
        }
      }
      const others = Object.keys(presence).filter((id) => id !== uid)
      if (hostNow && !others.length && humanCount(slots) === 0) {
        slots = defaultSlots()
        try {
          localStorage.setItem(SLOTS_KEY, JSON.stringify(slots))
        } catch {
          /* ignore */
        }
      }
      if (hostNow) localStorage.removeItem(HOST_KEY)
      channel?.close()
    },
  }
}

const connectRemote = async (handlers) => {
  const cred = await Promise.race([
    signInAnonymously(auth),
    new Promise((_, reject) => {
      window.setTimeout(() => reject(new Error('auth timeout')), 12000)
    }),
  ])
  const authUid = cred.user.uid
  const uid = playClientId(authUid)
  const hostRef = ref(rtdb, `${ROOT}/host`)
  const slotsRef = ref(rtdb, `${ROOT}/slots`)
  const presenceRef = ref(rtdb, `${ROOT}/presence/${uid}`)
  const inputsRef = ref(rtdb, `${ROOT}/inputs/${uid}`)
  const allInputsRef = ref(rtdb, `${ROOT}/inputs`)
  const allPresenceRef = ref(rtdb, `${ROOT}/presence`)
  const cellsRef = ref(rtdb, `${ROOT}/snapCells`)
  const foodRef = ref(rtdb, `${ROOT}/snapFood`)
  const connectedRef = ref(rtdb, '.info/connected')
  const offsetRef = ref(rtdb, '.info/serverTimeOffset')

  let hostNow = false
  let hostKnown = false
  let claimedSlot = -1
  let playing = false
  let playLife = 0
  let closed = false
  let latestHost = null
  let latestPresence = {}
  let latestSlots = defaultSlots()
  let latestInputs = {}
  let latestCells = null
  let latestFood = null
  let serverOffset = 0
  let hostLoaded = false
  let presenceLoaded = false
  let slotsLoaded = false
  let electing = false
  let markSeatsReady = () => {}
  const seatsReady = new Promise((resolve) => {
    markSeatsReady = resolve
  })
  const unsubs = []

  const checkSeatsReady = () => {
    if (slotsLoaded && presenceLoaded) markSeatsReady()
  }

  const serverNow = () => Date.now() + serverOffset

  const presencePayload = () => ({
    at: serverTimestamp(),
    playing,
    slot: claimedSlot >= 0 ? claimedSlot : null,
    life: playLife,
  })

  const stampIsLive = (at) => {
    if (typeof at !== 'number') return false
    return serverNow() - at < HOST_STALE_MS
  }

  const presenceIsLive = (row) => presenceRowIsLive(row, serverNow())

  // Only an acting host refreshes `at`; live presence alone can belong to a client that never simulates.
  const hostIsLive = (host) => {
    if (!host?.uid && !host?.clientId) return false
    return stampIsLive(host.at)
  }

  const hostPayload = () => ({
    uid: authUid,
    clientId: uid,
    at: serverTimestamp(),
  })

  const becomeHost = async () => {
    if (electing) return
    electing = true
    try {
      // Optimistic local events would briefly report this client as host before the server agrees.
      const { committed, snapshot } = await runTransaction(
        hostRef,
        (current) => {
          if (current?.clientId && current.clientId !== uid && hostIsLive(current)) return
          if (!current?.clientId && current?.uid && current.uid !== authUid && hostIsLive(current)) {
            return
          }
          return hostPayload()
        },
        { applyLocally: false },
      )
      // Hidden writes raise no listener event on commit and the server doesn't echo them back.
      if (committed && !closed) {
        latestHost = snapshot.val()
        syncHost()
      }
    } catch (err) {
      warnWrite('becomeHost')(err)
    } finally {
      electing = false
    }
  }

  const applyLatestWorld = () => {
    if (hostNow) return
    if (latestCells) handlers.onCells?.(latestCells)
    if (latestFood) handlers.onFood?.(latestFood)
  }

  const vacantFor = (slot) => (slot === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' })

  const clearSlotDisconnect = async (slot) => {
    if (slot < 0) return
    await onDisconnect(ref(rtdb, `${ROOT}/slots/${slot}`)).cancel()
  }

  const armSlotDisconnect = async (slot) => {
    if (slot < 0) return
    await onDisconnect(ref(rtdb, `${ROOT}/slots/${slot}`)).set(vacantFor(slot))
  }

  const armDisconnects = async () => {
    await onDisconnect(presenceRef).remove()
    await onDisconnect(inputsRef).remove()
    if (claimedSlot >= 0) await armSlotDisconnect(claimedSlot)
    if (hostNow) await onDisconnect(hostRef).remove()
    else await onDisconnect(hostRef).cancel()
  }

  const setHostDisconnect = async (on) => {
    if (on) await onDisconnect(hostRef).remove()
    else await onDisconnect(hostRef).cancel()
  }

  const otherLive = () => {
    const live = livePresenceMap(latestPresence, serverNow())
    return Object.keys(live).filter((id) => id !== uid)
  }

  const worldInUse = () => {
    // Stale human seats without live presence do not count — those are abandoned.
    if (!presenceLoaded) return true
    if (claimedSlot >= 0) return true
    if (otherLive().length) return true
    return false
  }

  const seatHeldByLiveHuman = (seat) => {
    if (seat?.kind !== 'human' || !seat.uid) return false
    if (seat.uid === uid) return true
    return presenceIsLive(latestPresence[seat.uid])
  }

  const restoreClaimedSeat = () => {
    if (claimedSlot < 0) return
    const slots = latestSlots ? { ...latestSlots } : defaultSlots()
    const row = slots[claimedSlot]
    if (row?.kind === 'human' && row.uid === uid) return
    const seat = { kind: 'human', uid, at: Date.now() }
    slots[claimedSlot] = seat
    latestSlots = slots
    set(ref(rtdb, `${ROOT}/slots/${claimedSlot}`), seat).catch(warnWrite('slotsRestore'))
    handlers.onSlots?.(slots)
  }

  const inheritWorld = () => {
    if (latestCells) handlers.onCells?.(latestCells)
    if (latestFood) handlers.onFood?.(latestFood)
    handlers.onInputs?.(liveInputs())
    restoreClaimedSeat()
    handlers.onHostChange?.(true)
  }

  const slotEqual = (a, b) =>
    (a?.kind || null) === (b?.kind || null) && (a?.uid || null) === (b?.uid || null)

  const liveInputs = () => {
    const live = livePresenceMap(latestPresence, serverNow())
    const next = {}
    for (const [id, input] of Object.entries(latestInputs)) {
      if (!input) continue
      if (id === uid || live[id]) next[id] = input
    }
    return next
  }

  const pruneStaleInputs = () => {
    if (!hostNow || closed) return
    const live = livePresenceMap(latestPresence, serverNow())
    for (const id of Object.keys(latestInputs)) {
      if (!id || id === uid || live[id]) continue
      set(ref(rtdb, `${ROOT}/inputs/${id}`), null).catch(warnWrite('inputPrune'))
    }
  }

  const clearSharedWorld = () => {
    latestSlots = defaultSlots()
    latestCells = null
    latestFood = null
    set(slotsRef, latestSlots).catch(warnWrite('slotsReset'))
    set(cellsRef, null).catch(warnWrite('snapCellsReset'))
    set(foodRef, null).catch(warnWrite('snapFoodReset'))
    pruneStaleInputs()
  }

  const normalizeSlots = (next) => {
    const slots = { ...defaultSlots(), ...(next || {}) }
    for (let i = 0; i < SLOT_COUNT; i++) {
      const row = slots[i]
      if (!row || typeof row !== 'object') {
        slots[i] = i === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' }
        continue
      }
      if (row.kind === 'human' && row.uid) {
        slots[i] = { kind: 'human', uid: row.uid, at: Number(row.at) || Date.now() }
      } else if (row.kind === 'empty') {
        slots[i] = { kind: 'empty' }
      } else {
        slots[i] = { kind: 'ai' }
      }
    }
    return slots
  }

  const setHostState = (next) => {
    if (next === hostNow && hostKnown) return
    const wasHost = hostNow
    hostNow = next
    hostKnown = true
    setHostDisconnect(hostNow).catch(warnWrite('hostDisconnect'))
    if (next && !wasHost) {
      if (worldInUse()) inheritWorld()
      else {
        clearSharedWorld()
        handlers.onHostChange?.(true, { empty: true })
      }
      return
    }
    handlers.onHostChange?.(hostNow)
    if (!hostNow) applyLatestWorld()
  }

  const syncHost = () => {
    if (closed || !hostLoaded || !presenceLoaded) return
    if (!hostIsLive(latestHost)) becomeHost()
    setHostState(latestHost?.clientId === uid && hostIsLive(latestHost))
  }

  const emitLivePresence = () => {
    handlers.onPresence?.(livePresenceMap(latestPresence, serverNow()))
  }

  const flushBeat = () => {
    if (closed) return
    set(presenceRef, presencePayload()).catch(warnWrite('presence'))
    if (hostNow) {
      update(hostRef, hostPayload()).catch(warnWrite('host'))
      pruneStaleInputs()
      handlers.onInputs?.(liveInputs())
    }
    emitLivePresence()
    syncHost()
  }

  unsubs.push(
    onValue(offsetRef, (snap) => {
      if (closed) return
      serverOffset = Number(snap.val()) || 0
    }),
  )

  unsubs.push(
    onValue(connectedRef, async (snap) => {
      if (closed || snap.val() !== true) return
      try {
        await armDisconnects()
        await set(presenceRef, presencePayload())
      } catch (err) {
        warnWrite('reconnect')(err)
      }
      syncHost()
    }),
  )

  unsubs.push(
    onValue(hostRef, (snap) => {
      if (closed) return
      latestHost = snap.val()
      hostLoaded = true
      syncHost()
    }),
  )

  unsubs.push(
    onValue(slotsRef, (snap) => {
      if (closed) return
      latestSlots = { ...defaultSlots(), ...(snap.val() || {}) }
      slotsLoaded = true
      checkSeatsReady()
      handlers.onSlots?.(latestSlots)
    }),
  )

  unsubs.push(
    onValue(cellsRef, (snap) => {
      if (closed) return
      latestCells = snap.val()
      if (!hostNow && latestCells) handlers.onCells?.(latestCells)
    }),
  )

  unsubs.push(
    onValue(foodRef, (snap) => {
      if (closed) return
      latestFood = snap.val()
      if (!hostNow && latestFood) handlers.onFood?.(latestFood)
    }),
  )

  unsubs.push(
    onValue(allInputsRef, (snap) => {
      if (closed) return
      latestInputs = snap.val() || {}
      if (hostNow) {
        pruneStaleInputs()
        handlers.onInputs?.(liveInputs())
      }
    }),
  )

  unsubs.push(
    onValue(allPresenceRef, (snap) => {
      if (closed) return
      latestPresence = snap.val() || {}
      presenceLoaded = true
      checkSeatsReady()
      emitLivePresence()
      syncHost()
    }),
  )

  const beat = window.setInterval(flushBeat, HEARTBEAT_MS)
  const onVisible = () => {
    if (document.visibilityState === 'visible') flushBeat()
  }
  document.addEventListener('visibilitychange', onVisible)

  return {
    uid,
    isHost: () => hostNow,
    getSlots: () => latestSlots,
    async claimSlot(preferredSlot = -1) {
      // Without loaded presence every seat looks abandoned and could be stolen.
      await seatsReady
      const existing = slotOfUid(latestSlots, uid)
      if (existing >= 0) {
        claimedSlot = existing
        await armSlotDisconnect(existing)
        await set(presenceRef, presencePayload())
        return { slot: existing }
      }

      const tryOrder = []
      const preferred = Number(preferredSlot)
      if (Number.isInteger(preferred) && preferred >= 0 && preferred < SLOT_COUNT) {
        tryOrder.push(preferred)
      }
      if (!tryOrder.includes(EXTRA_SLOT)) tryOrder.push(EXTRA_SLOT)
      for (let i = 1; i <= AI_COUNT; i++) {
        if (!tryOrder.includes(i)) tryOrder.push(i)
      }

      for (const candidate of tryOrder) {
        const held = latestSlots?.[candidate]
        if (held?.kind === 'human' && held.uid !== uid && seatHeldByLiveHuman(held)) {
          continue
        }
        try {
          const { committed, snapshot } = await runTransaction(
            ref(rtdb, `${ROOT}/slots/${candidate}`),
            (seat) => {
              if (seat?.kind === 'human' && seat.uid && seat.uid !== uid) {
                if (presenceIsLive(latestPresence[seat.uid])) return
              }
              if (seat?.kind === 'human' && seat.uid === uid) return seat
              return { kind: 'human', uid, at: Date.now() }
            },
          )
          const next = snapshot?.val()
          if (!committed || next?.kind !== 'human' || next.uid !== uid) continue
          if (claimedSlot >= 0 && claimedSlot !== candidate) await clearSlotDisconnect(claimedSlot)
          claimedSlot = candidate
          await armSlotDisconnect(candidate)
          await set(presenceRef, presencePayload())
          return { slot: candidate }
        } catch (err) {
          warnWrite('claimSlot')(err)
        }
      }
      return { full: true }
    },
    async releaseSlot() {
      if (claimedSlot < 0) return
      const slot = claimedSlot
      await clearSlotDisconnect(slot)
      const vacant = vacantFor(slot)
      await runTransaction(ref(rtdb, `${ROOT}/slots/${slot}`), (current) => {
        if (current?.kind === 'human' && current.uid && current.uid !== uid) return
        return vacant
      })
      claimedSlot = -1
      playing = false
      await set(presenceRef, presencePayload())
    },
    writeInput(input) {
      if (closed) return
      set(inputsRef, { ...input, at: serverTimestamp() }).catch(warnWrite('input'))
    },
    writePresence(next) {
      playing = !!next.playing
      if (typeof next.life === 'number') playLife = next.life
      if (Number.isInteger(Number(next.slot)) && Number(next.slot) >= 0) {
        claimedSlot = Number(next.slot)
      }
      set(presenceRef, presencePayload()).catch(warnWrite('presence'))
    },
    publishCells(payload) {
      if (!hostNow || closed) return
      set(cellsRef, payload).catch(warnWrite('snapCells'))
    },
    publishFood(payload) {
      if (!hostNow || closed) return
      set(foodRef, payload).catch(warnWrite('snapFood'))
    },
    writeSlots(next) {
      if (!hostNow || closed) return
      const slots = normalizeSlots(next)
      const prev = normalizeSlots(latestSlots)
      latestSlots = slots
      for (let i = 0; i < SLOT_COUNT; i++) {
        if (slotEqual(prev[i], slots[i])) continue
        set(ref(rtdb, `${ROOT}/slots/${i}`), slots[i]).catch(warnWrite('slot'))
      }
    },
    disconnect() {
      if (closed) return
      closed = true
      window.clearInterval(beat)
      document.removeEventListener('visibilitychange', onVisible)
      for (const unsub of unsubs) unsub()
      const slot = claimedSlot
      // Stale seats without live presence should not block a full world wipe.
      const wipe = hostNow && !otherLive().length
      claimedSlot = -1
      playing = false
      if (slot >= 0) clearSlotDisconnect(slot).catch(warnWrite('slotDisconnectCancel'))
      onDisconnect(hostRef).cancel().catch(warnWrite('hostDisconnectCancel'))
      set(presenceRef, null).catch(warnWrite('presenceClear'))
      set(inputsRef, null).catch(warnWrite('inputClear'))
      if (wipe) clearSharedWorld()
      else if (slot >= 0) {
        const vacant = vacantFor(slot)
        runTransaction(ref(rtdb, `${ROOT}/slots/${slot}`), (current) => {
          if (current?.kind === 'human' && current.uid && current.uid !== uid) return
          return vacant
        }).catch(warnWrite('slotRelease'))
      }
      if (hostNow) set(hostRef, null).catch(warnWrite('hostClear'))
    },
  }
}

export const connectPlaySession = async (handlers) => {
  try {
    return await connectRemote(handlers)
  } catch (err) {
    console.warn('play session offline, using local world', err)
    handlers.onError?.(err)
    return connectLocal(handlers)
  }
}
