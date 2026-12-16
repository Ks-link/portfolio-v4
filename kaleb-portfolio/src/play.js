import {
  LEADERBOARD_SIZE,
  NAME_PATTERN,
  sanitizeName,
  scoreQualifies,
  subscribeTop10,
  submitScore,
} from './leaderboard.js'
import {
  AI_COUNT,
  EXTRA_SLOT,
  MAX_HUMANS,
  SLOT_COUNT,
  connectPlaySession,
  defaultSlots,
  livePresenceMap,
  packCells,
  packFood,
  slotOfUid,
  unpackCells,
  unpackFood,
} from './play-net.js'
import { AI_COLORS, DEFAULT_ACCENT, FOOD_PALETTE } from './blob-colors.js'
import { createPlaySfx } from './play-sfx.js'

const GRID = 88
const WORLD = GRID * 48
const FOOD_COUNT = 1600
const FOOD_MASS = 1.15
const START_MASS = 42
const MIN_SPLIT_MASS = 36
const MAX_CELLS = 8
// Three splits fill 8 pieces. A bigger blob may keep going: the cap doubles
// each time total mass can still cover another full set of minimum-size pieces.
const MAX_CELL_CAP = 32
const EAT_RATIO = 1.15
const MERGE_DELAY = 10
const MERGE_TOUCH = 1.02
const MERGE_FINISH = 0.24
const MERGE_PULL = 1.25
const MERGE_SEEK = 24
const LAUNCH_SPEED = 960
const EJECT_RATE = 14
const EJECT_MIN_MASS = 20
const EJECT_BOOST = 2.4
const EJECT_SAFE = 0.6
const EJECT_SLIDE = 0.18
const EJECT_SEQ_MAX = 40
const FOOD_CAP = 2000
const AI_RESPAWN_WAIT = 2.2
const TAP_MS = 280
const TAP_DIST = 16
const STICK_RADIUS = 52
const STICK_DEAD = 0.12
const STICK_ZONE = 0.45
const STICK_AIM = 2400
const SHOOT_CORNER = 150
const AI_HUNT_RANGE = 520
const AI_FLEE_PAD = 180
const AI_DANGER_PAD = 80
const AI_FLEE_STEP = 420
const AI_LAUNCH_NEAR = 90
const AI_LAUNCH_FAR = 340
const AI_LAUNCH_THREAT_PAD = 140
const AI_REACT_MIN = 0.1
const AI_REACT_MAX = 0.4
const SPAWN_PROTECT = 5
const CELL_PUB_MS = 80
const FOOD_PUB_MS = 500
const INPUT_PUB_MS = 50
const SNAP_DT = CELL_PUB_MS / 1000
const REMOTE_SNAP_RATE = 14
const INTERP_DELAY = 0.12
const MAX_SNAP_BUFFER = 8
// How long a guest hides a cell it ate while waiting for the host to drop it.
const EATEN_HIDE_MS = 1500
const EXTRAP_LIMIT = 0.08

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const rand = (min, max) => min + Math.random() * (max - min)
const clamp = (n, min, max) => Math.min(max, Math.max(min, n))
const hypot = Math.hypot
const damp = (current, target, lambda, dt) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt))

const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

const dampAngle = (current, target, lambda, dt) => {
  const diff = wrapAngle(target - current)
  return wrapAngle(current + diff * (1 - Math.exp(-lambda * dt)))
}

const radiusOf = (mass) => Math.sqrt(Math.max(mass, 0.2)) * 4.15
const speedOf = (mass) => 620 / Math.pow(mass + 28, 0.38)

const cellLimitForMass = (mass) => {
  let limit = MAX_CELLS
  let need = MIN_SPLIT_MASS * MAX_CELLS
  while (limit < MAX_CELL_CAP && mass >= need) {
    limit *= 2
    need *= 2
  }
  return limit
}

const pointOn = (x, y, angle, r) => [x + Math.cos(angle) * r, y + Math.sin(angle) * r]

const metaballPath = (ctx, x1, y1, r1, x2, y2, r2) => {
  const d = hypot(x2 - x1, y2 - y1)
  if (d < 0.001 || d >= (r1 + r2) * 1.35) return false
  if (d <= Math.abs(r1 - r2) * 0.96) return false

  const v = 0.62
  let u1 = 0
  let u2 = 0
  if (d < r1 + r2) {
    u1 = Math.acos(clamp((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d), -1, 1))
    u2 = Math.acos(clamp((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d), -1, 1))
  }
  const angleBetween = Math.atan2(y1 - y2, x1 - x2)
  const maxSpread = Math.acos(clamp((r1 - r2) / d, -1, 1))
  const a1 = angleBetween + u1 + (maxSpread - u1) * v
  const a2 = angleBetween - u1 - (maxSpread - u1) * v
  const a3 = angleBetween + Math.PI - u2 - (Math.PI - u2 - maxSpread) * v
  const a4 = angleBetween - Math.PI + u2 + (Math.PI - u2 - maxSpread) * v
  const [p1x, p1y] = pointOn(x1, y1, a1, r1)
  const [p2x, p2y] = pointOn(x1, y1, a2, r1)
  const [p3x, p3y] = pointOn(x2, y2, a3, r2)
  const [p4x, p4y] = pointOn(x2, y2, a4, r2)
  const handle = Math.min(2.6 * v, hypot(p1x - p3x, p1y - p3y) / (r1 + r2)) * Math.min(1, (d * 2) / (r1 + r2))
  const h1 = r1 * handle
  const h2 = r2 * handle
  const half = Math.PI / 2
  ctx.moveTo(p1x, p1y)
  ctx.bezierCurveTo(
    p1x + Math.cos(a1 - half) * h1,
    p1y + Math.sin(a1 - half) * h1,
    p3x + Math.cos(a3 + half) * h2,
    p3y + Math.sin(a3 + half) * h2,
    p3x,
    p3y,
  )
  ctx.lineTo(p4x, p4y)
  ctx.bezierCurveTo(
    p4x + Math.cos(a4 - half) * h2,
    p4y + Math.sin(a4 - half) * h2,
    p2x + Math.cos(a2 + half) * h1,
    p2y + Math.sin(a2 + half) * h1,
    p2x,
    p2y,
  )
  ctx.closePath()
  return true
}

const readTheme = () => {
  const s = getComputedStyle(document.documentElement)
  return {
    bg: s.getPropertyValue('--bg').trim() || '#fffff4',
    text: s.getPropertyValue('--text').trim() || '#322f2f',
    accent: s.getPropertyValue('--accent').trim() || DEFAULT_ACCENT,
  }
}

const massCenter = (cells) => {
  let m = 0
  let x = 0
  let y = 0
  for (const cell of cells) {
    m += cell.mass
    x += cell.x * cell.mass
    y += cell.y * cell.mass
  }
  if (m < 0.001) return { x: WORLD / 2, y: WORLD / 2, mass: 0 }
  return { x: x / m, y: y / m, mass: m }
}

// Random so ids minted by different clients don't collide.
const newCellId = () => Math.floor(Math.random() * 2 ** 32)

const makeCell = ({ x, y, mass, owner, color, vx = 0, vy = 0, mergeAt = 0, id = newCellId() }) => ({
  id,
  x,
  y,
  vx,
  vy,
  mass,
  owner,
  color,
  mergeAt,
  stretch: 0,
  angle: 0,
  phase: rand(0, Math.PI * 2),
  wobble: rand(0.7, 1.3),
  merging: false,
})

export const mountPlay = (root) => {
  if (!root) return { start() {}, stop() {}, kill() {}, get muted() { return false }, setMuted() {} }

  const sfx = createPlaySfx()

  const canvas = document.createElement('canvas')
  canvas.className = 'play-canvas'
  canvas.setAttribute('aria-hidden', 'true')

  const welcome = document.createElement('div')
  welcome.className = 'play-welcome'
  welcome.innerHTML = `
    <div class="play-leaderboard-wrap">
      <ol class="play-leaderboard" aria-label="Global leaderboard"></ol>
      <svg class="play-leaderboard-chevron" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" d="M10 5l7 7-7 7"/>
      </svg>
    </div>
    <button type="button" class="play-start" aria-label="Play">
      <span class="play-start-blob">
        <span class="play-start-shape">
          <span class="play-start-label">play</span>
        </span>
      </span>
    </button>
    <p class="play-full-error" hidden>the map is full — 12 players max</p>
    <form class="play-name-prompt">
      <p class="play-name-prompt-title">new high score <span class="play-name-prompt-score">0</span></p>
      <label class="play-name-field">
        <span class="play-name-field-label">name</span>
        <input
          class="play-name-input"
          type="text"
          maxlength="9"
          pattern="[A-Za-z0-9]+"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          inputmode="text"
          aria-label="Leaderboard name"
        />
      </label>
      <div class="play-name-actions">
        <button type="submit" class="play-name-save">save</button>
        <button type="button" class="play-name-skip">skip</button>
      </div>
    </form>
  `

  const hint = document.createElement('p')
  hint.className = 'play-hint'
  hint.innerHTML = `
    <span class="play-hint--desktop">space = shoot · <span class="play-hint-boost">click = boost</span></span>
  `

  const hud = document.createElement('div')
  hud.className = 'play-hud'
  hud.innerHTML = `
    <button type="button" class="play-eject" aria-label="Boost">
      <span class="play-eject-shape">
        <span class="play-eject-label">boost</span>
      </span>
    </button>
    <button type="button" class="play-shoot" aria-label="Shoot">
      <span class="play-shoot-shape">
        <span class="play-shoot-label">shoot</span>
      </span>
    </button>
    <div class="play-stick" hidden>
      <span class="play-stick-base"></span>
      <span class="play-stick-thumb"></span>
    </div>
  `

  const stats = document.createElement('p')
  stats.className = 'play-stats'
  stats.innerHTML = `
    <span class="play-stats-score">score 0</span>
    <span class="play-stats-kills">kills 0</span>
    <span class="play-stats-active">active 0</span>
  `

  root.replaceChildren(canvas, welcome, hint, stats, hud)
  const ctx = canvas.getContext('2d')
  const startBtn = welcome.querySelector('.play-start')
  const startBlob = welcome.querySelector('.play-start-blob')
  const fullError = welcome.querySelector('.play-full-error')
  const boardWrap = welcome.querySelector('.play-leaderboard-wrap')
  const boardEl = welcome.querySelector('.play-leaderboard')
  const nameForm = welcome.querySelector('.play-name-prompt')
  const nameInput = welcome.querySelector('.play-name-input')
  const nameScoreEl = welcome.querySelector('.play-name-prompt-score')
  const nameSkip = welcome.querySelector('.play-name-skip')
  const shootBtn = hud.querySelector('.play-shoot')
  const ejectBtn = hud.querySelector('.play-eject')
  const stickEl = hud.querySelector('.play-stick')
  const stickThumb = hud.querySelector('.play-stick-thumb')
  const statsScore = stats.querySelector('.play-stats-score')
  const statsKills = stats.querySelector('.play-stats-kills')
  const statsActive = stats.querySelector('.play-stats-active')

  const resetStatsDisplay = (score = 0, killCount = 0) => {
    statsScore.textContent = `score ${Math.round(score)}`
    statsKills.textContent = `kills ${killCount}`
  }

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const hoverNone = window.matchMedia('(hover: none)')
  const isMobileHud = () => hoverNone.matches
  const pointer = { x: WORLD / 2, y: WORLD / 2, valid: false }
  const mouse = { x: 0, y: 0, valid: false }
  const startMagnet = { x: 0, y: 0 }
  const camera = { x: WORLD / 2, y: WORLD / 2, zoom: 1 }
  const tap = { id: null, t: 0, x: 0, y: 0 }
  const stick = { id: null, ox: 0, oy: 0, nx: 0, ny: 0, mag: 0, lastNx: 1, lastNy: 0 }
  const heading = { angle: 0, alpha: 0 }

  let viewW = 1
  let viewH = 1
  let dpr = 1
  let running = false
  let playing = false
  let rafId = 0
  let hostTimer = 0
  let last = 0
  let time = 0
  let cells = []
  let food = []
  let aiRespawnAt = new Map()
  let spawnProtectUntil = new Map()
  let launchCool = 0
  let ejectHeld = false
  let ejectCarry = 0
  let boost = 0
  let split = false
  let aiLaunchCool = new Map()
  let kills = 0
  let peakScore = 0
  let boardEntries = []
  let pendingNameScore = 0
  let unsubBoard = null
  let naming = false
  let localOwner = -1
  let isHost = false
  let hostKnown = false
  let session = null
  let netSlots = defaultSlots()
  let netInputs = {}
  let netPresence = {}
  let lastSplitSeq = new Map()
  let lastKillSeq = new Map()
  let lastEjectSeq = new Map()
  let pendingSplitSeq = 0
  let pendingKillSeq = 0
  let pendingEjectSeq = 0
  let lastInputWrite = 0
  let lastCellPub = 0
  let lastFoodPub = 0
  let foodDirty = false
  let cellSnapBuffer = []
  let eatenCells = new Map()
  let hadLocalCells = false
  let playLife = 0
  let remotePlayLife = new Map()
  let remoteDead = new Set()
  let lastRemoteInput = new Map()
  let lastAdoptSig = new Map()
  let playLockedUntil = 0
  let claiming = false
  let sessionReady = null
  let slotDiffEnabled = false
  let emptyLobby = false

  const theme = { bg: '#fffff4', text: '#322f2f', accent: DEFAULT_ACCENT }

  const syncTheme = () => Object.assign(theme, readTheme())

  const resize = () => {
    const rect = root.getBoundingClientRect()
    viewW = Math.max(1, rect.width)
    viewH = Math.max(1, rect.height)
    dpr = Math.min(isMobileHud() ? 1.5 : 2, window.devicePixelRatio || 1)
    canvas.width = Math.round(viewW * dpr)
    canvas.height = Math.round(viewH * dpr)
  }

  const screenToWorld = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect()
    const sx = clientX - rect.left
    const sy = clientY - rect.top
    return {
      x: camera.x + (sx - viewW / 2) / camera.zoom,
      y: camera.y + (sy - viewH / 2) / camera.zoom,
    }
  }

  const setPointer = (clientX, clientY) => {
    mouse.x = clientX
    mouse.y = clientY
    mouse.valid = true
    const w = screenToWorld(clientX, clientY)
    pointer.x = w.x
    pointer.y = w.y
    pointer.valid = true
  }

  const refreshPointer = () => {
    if (!playing || isMobileHud() || !mouse.valid) return
    setPointer(mouse.x, mouse.y)
  }

  const localPoint = (clientX, clientY) => {
    const rect = root.getBoundingClientRect()
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  const hideStick = () => {
    stick.id = null
    stick.nx = 0
    stick.ny = 0
    stick.mag = 0
    stickEl.hidden = true
    stickThumb.style.transform = ''
  }

  const moveStick = (clientX, clientY) => {
    const p = localPoint(clientX, clientY)
    const dx = p.x - stick.ox
    const dy = p.y - stick.oy
    const dist = hypot(dx, dy)
    const clamped = Math.min(dist, STICK_RADIUS)
    const ux = dist > 0.001 ? dx / dist : 0
    const uy = dist > 0.001 ? dy / dist : 0
    stickThumb.style.transform = `translate(${ux * clamped}px, ${uy * clamped}px)`
    const raw = clamped / STICK_RADIUS
    if (raw < STICK_DEAD) {
      stick.nx = 0
      stick.ny = 0
      stick.mag = 0
      return
    }
    stick.nx = ux
    stick.ny = uy
    stick.mag = (raw - STICK_DEAD) / (1 - STICK_DEAD)
    stick.lastNx = ux
    stick.lastNy = uy
  }

  const showStick = (clientX, clientY) => {
    const p = localPoint(clientX, clientY)
    stick.ox = p.x
    stick.oy = p.y
    stickEl.hidden = false
    stickEl.style.left = `${p.x}px`
    stickEl.style.top = `${p.y}px`
    moveStick(clientX, clientY)
  }

  const ownerCells = (owner) => cells.filter((c) => Number(c.owner) === Number(owner))
  const isAIOwner = (owner) => netSlots[owner]?.kind === 'ai'
  const isHumanOwner = (owner) => netSlots[owner]?.kind === 'human'
  const isSpawnProtected = (owner) =>
    isHumanOwner(owner) && time < (spawnProtectUntil.get(owner) ?? 0)
  const humanColor = (owner) =>
    owner === EXTRA_SLOT ? theme.accent : AI_COLORS[(owner - 1 + AI_COLORS.length) % AI_COLORS.length]

  const cellRowsOf = (value) => {
    if (Array.isArray(value)) return value
    if (!value || typeof value !== 'object') return []
    return Object.keys(value)
      .filter((key) => Number.isInteger(Number(key)) && Number(key) >= 0)
      .sort((a, b) => Number(a) - Number(b))
      .map((key) => value[key])
  }

  const setMapFull = (full) => {
    welcome.classList.toggle('is-full', full)
    if (!fullError) return
    if (full) {
      fullError.textContent = 'the map is full — 12 players max'
      fullError.hidden = false
    } else {
      fullError.hidden = true
    }
  }

  const setPlayError = (message) => {
    welcome.classList.add('is-full')
    if (!fullError) return
    fullError.textContent = message
    fullError.hidden = false
  }

  const syncMapFull = () => {
    let humans = 0
    for (let i = 0; i < SLOT_COUNT; i++) {
      if (netSlots[i]?.kind === 'human') humans += 1
    }
    if (humans < MAX_HUMANS) setMapFull(false)
  }

  const clearSpot = (minDist, preferFarFrom) => {
    for (let i = 0; i < 28; i++) {
      const x = rand(180, WORLD - 180)
      const y = rand(180, WORLD - 180)
      let ok = true
      if (preferFarFrom) {
        if (hypot(x - preferFarFrom.x, y - preferFarFrom.y) < minDist * 1.6) ok = false
      }
      if (ok) {
        for (const cell of cells) {
          if (hypot(x - cell.x, y - cell.y) < minDist + radiusOf(cell.mass)) {
            ok = false
            break
          }
        }
      }
      if (ok) return { x, y }
    }
    return { x: rand(400, WORLD - 400), y: rand(400, WORLD - 400) }
  }

  const spawnFoodOne = () => {
    const ci = Math.floor(Math.random() * FOOD_PALETTE.length)
    food.push({
      x: rand(24, WORLD - 24),
      y: rand(24, WORLD - 24),
      mass: FOOD_MASS,
      phase: rand(0, Math.PI * 2),
      color: FOOD_PALETTE[ci],
      ci,
    })
    foodDirty = true
  }

  const ejectPellet = (owner, fromX, fromY, x, y) => {
    if (food.length >= FOOD_CAP) {
      const oldest = food.findIndex((p) => p.ejected)
      if (oldest < 0) return false
      food.splice(oldest, 1)
    }
    const ci = Math.floor(Math.random() * FOOD_PALETTE.length)
    food.push({
      x: clamp(x, 24, WORLD - 24),
      y: clamp(y, 24, WORLD - 24),
      mass: FOOD_MASS,
      phase: rand(0, Math.PI * 2),
      color: FOOD_PALETTE[ci],
      ci,
      ejected: true,
      owner: Number(owner),
      safeUntil: time + EJECT_SAFE,
      fromX,
      fromY,
      bornAt: time,
    })
    foodDirty = true
    return true
  }

  const canEatPellet = (cell, pellet) =>
    !pellet.ejected || pellet.owner !== Number(cell.owner) || time >= pellet.safeUntil

  const adoptLocalSpawn = (pos) => {
    camera.x = pos.x
    camera.y = pos.y
    pointer.x = pos.x
    pointer.y = pos.y
    pointer.valid = false
    kills = 0
    peakScore = Math.round(START_MASS)
    hadLocalCells = true
    resetStatsDisplay(START_MASS, 0)
  }

  const adoptRemoteInputSeqs = (owner) => {
    const uid = netSlots[owner]?.uid
    if (!uid) return
    const input = netInputs[uid]
    lastSplitSeq.set(uid, input?.splitSeq || 0)
    lastKillSeq.set(uid, input?.killSeq || 0)
    lastEjectSeq.set(uid, input?.ejectSeq || 0)
  }

  const ownerForRemote = (uid, presence) => {
    const held = slotOfUid(netSlots, uid)
    if (held >= 0) return held
    if (presence?.slot === 0 || presence?.slot === '0') return 0
    const slot = Number(presence?.slot)
    if (!Number.isInteger(slot) || slot < 1 || slot >= SLOT_COUNT) return -1
    return slot
  }

  const spawnHuman = (owner, at = null) => {
    cells = cells.filter((c) => Number(c.owner) !== Number(owner))
    const pos = at
      ? { x: clamp(at.x, 180, WORLD - 180), y: clamp(at.y, 180, WORLD - 180) }
      : clearSpot(160)
    cells.push(
      makeCell({
        x: pos.x,
        y: pos.y,
        mass: START_MASS,
        owner: Number(owner),
        color: humanColor(owner),
      }),
    )
    spawnProtectUntil.set(owner, time + SPAWN_PROTECT)
    remoteDead.delete(owner)
    adoptRemoteInputSeqs(owner)
    if (owner === localOwner) adoptLocalSpawn(pos)
  }

  const replaceAIWithHuman = (owner) => {
    const prev = massCenter(ownerCells(owner))
    spawnHuman(owner, prev.mass ? prev : null)
  }

  const spawnAI = (owner) => {
    if (owner === localOwner) return
    cells = cells.filter((c) => Number(c.owner) !== Number(owner))
    const avoid = localOwner >= 0 ? massCenter(ownerCells(localOwner)) : null
    const pos = clearSpot(220, avoid?.mass ? avoid : null)
    cells.push(
      makeCell({
        x: pos.x,
        y: pos.y,
        mass: rand(START_MASS * 0.7, START_MASS * 1.35),
        owner: Number(owner),
        color: AI_COLORS[(owner - 1) % AI_COLORS.length],
      }),
    )
    aiRespawnAt.delete(owner)
    aiLaunchCool.set(owner, 1.2 + Math.random() * 2)
  }

  const seatHuman = (owner, uid) => {
    netSlots = { ...netSlots, [owner]: { kind: 'human', uid, at: Date.now() } }
    session?.writeSlots(netSlots)
    cells = cells.filter((c) => Number(c.owner) !== Number(owner))
    aiRespawnAt.delete(owner)
    aiLaunchCool.delete(owner)
  }

  const clearArena = () => {
    syncTheme()
    cells = []
    food = []
    cellSnapBuffer = []
    eatenCells = new Map()
    time = 0
    launchCool = 0
    aiRespawnAt = new Map()
    spawnProtectUntil = new Map()
    aiLaunchCool = new Map()
    kills = 0
    foodDirty = true
    camera.x = WORLD / 2
    camera.y = WORLD / 2
    camera.zoom = 0.78
  }

  const anyPresent = () => {
    if (running) return true
    for (const row of Object.values(netPresence)) {
      if (row) return true
    }
    return false
  }

  const arenaPopulated = () => food.length > 0 || cells.some((c) => isAIOwner(c.owner))

  const populateArena = () => {
    syncTheme()
    if (!food.length) {
      for (let i = 0; i < FOOD_COUNT; i++) spawnFoodOne()
    }
    for (let i = 1; i <= AI_COUNT; i++) {
      if (!isAIOwner(i) || i === localOwner) continue
      if (!ownerCells(i).length) spawnAI(i)
    }
  }

  const vacateArena = () => {
    cells = cells.filter((c) => !isAIOwner(c.owner))
    if (food.length) {
      food = []
      foodDirty = true
    }
    aiRespawnAt = new Map()
    aiLaunchCool = new Map()
  }

  const syncArena = () => {
    if (session && !isHost) return
    if (anyPresent()) {
      if (!arenaPopulated()) {
        populateArena()
        lastCellPub = 0
        lastFoodPub = 0
      }
      return
    }
    if (food.length || cells.some((c) => isAIOwner(c.owner))) {
      vacateArena()
      lastCellPub = 0
      lastFoodPub = 0
    }
  }

  const clampCell = (cell) => {
    const r = radiusOf(cell.mass)
    const nx = clamp(cell.x, r, WORLD - r)
    const ny = clamp(cell.y, r, WORLD - r)
    if (nx !== cell.x) cell.vx *= 0.2
    if (ny !== cell.y) cell.vy *= 0.2
    cell.x = nx
    cell.y = ny
  }

  const steerCell = (cell, tx, ty, dt, speedScale = 1) => {
    const dx = tx - cell.x
    const dy = ty - cell.y
    const dist = hypot(dx, dy) || 1
    const max = speedOf(cell.mass) * speedScale
    const spd = Math.min(max, dist * 3.4)
    const ax = (dx / dist) * spd
    const ay = (dy / dist) * spd
    const follow = cell.mergeAt > time ? 1.6 : cell.merging ? 0.9 : 5.5
    cell.vx = damp(cell.vx, ax, follow, dt)
    cell.vy = damp(cell.vy, ay, follow, dt)
    cell.x += cell.vx * dt
    cell.y += cell.vy * dt
    clampCell(cell)
  }

  const tickStretch = (cell, dt) => {
    if (reduceMotion) {
      cell.stretch = 0
      return
    }
    if (cell.merging) return
    const spd = hypot(cell.vx, cell.vy)
    const target = Math.min(0.42, (spd / 1000) * 0.36)
    cell.stretch = damp(cell.stretch, target, 8, dt)
    if (spd > 8) cell.angle = Math.atan2(cell.vy, cell.vx)
  }

  const splitCell = (cell, dirX, dirY) => {
    if (cell.mass < MIN_SPLIT_MASS) return false
    const mine = ownerCells(cell.owner)
    let mass = 0
    for (const piece of mine) mass += piece.mass
    if (mine.length >= cellLimitForMass(mass)) return false
    const dist = hypot(dirX, dirY) || 1
    const nx = dirX / dist
    const ny = dirY / dist
    const half = cell.mass / 2
    const r = radiusOf(half)
    cell.mass = half
    cell.mergeAt = time + MERGE_DELAY
    const shot = makeCell({
      x: cell.x + nx * (r + 2),
      y: cell.y + ny * (r + 2),
      mass: half,
      owner: cell.owner,
      color: cell.color,
      vx: nx * LAUNCH_SPEED + cell.vx,
      vy: ny * LAUNCH_SPEED + cell.vy,
      mergeAt: time + MERGE_DELAY,
    })
    shot.aiMode = cell.aiMode || 'idle'
    shot.aiHunt = cell.aiHunt || null
    shot.aiPending = null
    shot.aiReactAt = 0
    cells.push(shot)
    clampCell(cell)
    clampCell(shot)
    return true
  }

  const launchOwner = (owner, tx, ty) => {
    const mine = ownerCells(owner)
    let did = false
    for (const cell of [...mine]) {
      if (splitCell(cell, tx - cell.x, ty - cell.y)) did = true
    }
    return did
  }

  const canEat = (eater, prey) => {
    if (isAIOwner(eater.owner) && isSpawnProtected(prey.owner)) return false
    if (eater.mass < prey.mass * EAT_RATIO) return false
    const er = radiusOf(eater.mass)
    const pr = radiusOf(prey.mass)
    const dist = hypot(eater.x - prey.x, eater.y - prey.y)
    return dist < er - pr * 0.32
  }

  const absorb = (eater, preyIndex) => {
    const prey = cells[preyIndex]
    const lastOfOwner = prey.owner !== eater.owner && ownerCells(prey.owner).length === 1
    eater.mass += prey.mass
    cells.splice(preyIndex, 1)
    if (lastOfOwner && eater.owner === localOwner) kills += 1
    if (Number(eater.owner) === Number(localOwner) && Number(prey.owner) !== Number(eater.owner)) {
      // Host snapshots still hold this cell; hide it so it can't be eaten again.
      if (session && !isHost && prey.id != null) {
        eatenCells.set(prey.id, performance.now() + EATEN_HIDE_MS)
      }
      sfx.kill()
    }
  }

  const liveUserCount = () => {
    const live = livePresenceMap(netPresence)
    let n = 0
    for (const row of Object.values(live)) {
      if (row) n += 1
    }
    if (!n && session) n = 1
    return n
  }

  const syncLiveCount = () => {
    statsActive.textContent = `active ${liveUserCount()}`
  }

  const syncStats = () => {
    const mass = Math.round(massCenter(ownerCells(localOwner)).mass)
    if (mass > peakScore) peakScore = mass
    statsScore.textContent = `score ${mass}`
    statsKills.textContent = `kills ${kills}`
  }

  const sameOwnerMergeReady = (a, b) =>
    a.owner === b.owner && time >= a.mergeAt && time >= b.mergeAt

  const tickMergePull = (dt) => {
    if (reduceMotion) {
      for (const cell of cells) cell.merging = false
      return
    }

    const groups = new Map()
    for (const cell of cells) {
      const pack = groups.get(cell.owner)
      if (pack) pack.push(cell)
      else groups.set(cell.owner, [cell])
    }
    for (const pack of groups.values()) {
      if (pack.length < 2) continue
      const com = massCenter(pack)
      for (const cell of pack) {
        const dx = com.x - cell.x
        const dy = com.y - cell.y
        const dist = hypot(dx, dy)
        if (dist < 8) continue
        const step = Math.min(dist, MERGE_SEEK * dt)
        const nx = dx / dist
        const ny = dy / dist
        cell.x += nx * step
        cell.y += ny * step
        cell.vx += nx * MERGE_SEEK * dt
        cell.vy += ny * MERGE_SEEK * dt
        clampCell(cell)
      }
    }

    const sticky = new Set()
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i]
        const b = cells[j]
        if (!sameOwnerMergeReady(a, b)) continue
        const ra = radiusOf(a.mass)
        const rb = radiusOf(b.mass)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dist = hypot(dx, dy) || 0.001
        const hold = a.merging && b.merging
        if (dist > (ra + rb) * (hold ? 1.22 : MERGE_TOUCH)) continue

        sticky.add(a)
        sticky.add(b)
        const total = a.mass + b.mass
        const cx = (a.x * a.mass + b.x * b.mass) / total
        const cy = (a.y * a.mass + b.y * b.mass) / total
        const mx = (a.vx * a.mass + b.vx * b.mass) / total
        const my = (a.vy * a.mass + b.vy * b.mass) / total
        a.x = damp(a.x, cx, MERGE_PULL, dt)
        a.y = damp(a.y, cy, MERGE_PULL, dt)
        b.x = damp(b.x, cx, MERGE_PULL, dt)
        b.y = damp(b.y, cy, MERGE_PULL, dt)
        a.vx = damp(a.vx, mx, 3.2, dt)
        a.vy = damp(a.vy, my, 3.2, dt)
        b.vx = damp(b.vx, mx, 3.2, dt)
        b.vy = damp(b.vy, my, 3.2, dt)
        a.angle = Math.atan2(dy, dx)
        b.angle = a.angle
        const reach = clamp((dist / (ra + rb) - MERGE_FINISH) * 0.55, 0, 0.38)
        a.stretch = Math.max(a.stretch, reach)
        b.stretch = Math.max(b.stretch, reach)
        clampCell(a)
        clampCell(b)
      }
    }
    for (const cell of cells) cell.merging = sticky.has(cell)
  }

  const resolveMoving = () => {
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i]
        const b = cells[j]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dist = hypot(dx, dy) || 0.001
        const ra = radiusOf(a.mass)
        const rb = radiusOf(b.mass)

        if (a.owner === b.owner) {
          const mergeReady = time >= a.mergeAt && time >= b.mergeAt
          const minDist = (ra + rb) * 0.92
          const touching = dist <= (ra + rb) * MERGE_TOUCH
          const finishAt = Math.max(6, (ra + rb) * MERGE_FINISH)
          if (mergeReady && touching && (reduceMotion || dist < finishAt)) {
            const keep = a.mass >= b.mass ? a : b
            const drop = keep === a ? j : i
            const total = a.mass + b.mass
            keep.x = (a.x * a.mass + b.x * b.mass) / total
            keep.y = (a.y * a.mass + b.y * b.mass) / total
            keep.mass = total
            keep.vx = (a.vx * a.mass + b.vx * b.mass) / total
            keep.vy = (a.vy * a.mass + b.vy * b.mass) / total
            keep.merging = false
            cells.splice(drop, 1)
            return true
          }
          if (!mergeReady && dist < minDist) {
            const push = ((minDist - dist) / 2) * 0.65
            const nx = dx / dist
            const ny = dy / dist
            a.x -= nx * push
            a.y -= ny * push
            b.x += nx * push
            b.y += ny * push
            clampCell(a)
            clampCell(b)
          }
          continue
        }

        if (canEat(a, b)) {
          absorb(a, j)
          return true
        }
        if (canEat(b, a)) {
          absorb(b, i)
          return true
        }
      }
    }
    return false
  }

  const resolveMovingOwn = () => {
    if (localOwner < 0) return false
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i]
      if (Number(a.owner) !== Number(localOwner)) continue
      for (let j = 0; j < cells.length; j++) {
        if (i === j) continue
        const b = cells[j]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const dist = hypot(dx, dy) || 0.001
        const ra = radiusOf(a.mass)
        const rb = radiusOf(b.mass)

        if (Number(a.owner) === Number(b.owner)) {
          const mergeReady = time >= a.mergeAt && time >= b.mergeAt
          const minDist = (ra + rb) * 0.92
          const touching = dist <= (ra + rb) * MERGE_TOUCH
          const finishAt = Math.max(6, (ra + rb) * MERGE_FINISH)
          if (mergeReady && touching && (reduceMotion || dist < finishAt)) {
            const keep = a.mass >= b.mass ? a : b
            const drop = keep === a ? j : i
            const total = a.mass + b.mass
            keep.x = (a.x * a.mass + b.x * b.mass) / total
            keep.y = (a.y * a.mass + b.y * b.mass) / total
            keep.mass = total
            keep.vx = (a.vx * a.mass + b.vx * b.mass) / total
            keep.vy = (a.vy * a.mass + b.vy * b.mass) / total
            keep.merging = false
            cells.splice(drop, 1)
            return true
          }
          if (!mergeReady && dist < minDist) {
            const push = ((minDist - dist) / 2) * 0.65
            const nx = dx / dist
            const ny = dy / dist
            a.x -= nx * push
            a.y -= ny * push
            b.x += nx * push
            b.y += ny * push
            clampCell(a)
            clampCell(b)
          }
          continue
        }

        if (canEat(a, b)) {
          absorb(a, j)
          return true
        }
        if (canEat(b, a)) {
          absorb(b, i)
          return true
        }
      }
    }
    return false
  }

  const eatFood = () => {
    for (const cell of cells) {
      const reach = radiusOf(cell.mass) * 0.92
      for (let i = food.length - 1; i >= 0; i--) {
        const pellet = food[i]
        const dx = cell.x - pellet.x
        if (Math.abs(dx) > reach) continue
        const dy = cell.y - pellet.y
        if (Math.abs(dy) > reach) continue
        if (hypot(dx, dy) < reach && canEatPellet(cell, pellet)) {
          cell.mass += pellet.mass
          food.splice(i, 1)
          noteEat(cell)
          if (!pellet.ejected && anyPresent()) spawnFoodOne()
          else foodDirty = true
        }
      }
    }
  }

  const eatFoodForOwner = (owner) => {
    for (const cell of ownerCells(owner)) {
      const reach = radiusOf(cell.mass) * 0.92
      for (let i = food.length - 1; i >= 0; i--) {
        const pellet = food[i]
        const dx = cell.x - pellet.x
        if (Math.abs(dx) > reach) continue
        const dy = cell.y - pellet.y
        if (Math.abs(dy) > reach) continue
        if (hypot(dx, dy) < reach && canEatPellet(cell, pellet)) {
          cell.mass += pellet.mass
          food.splice(i, 1)
          noteEat(cell)
        }
      }
    }
  }

  const clearFoodUnderOwner = (owner) => {
    let cleared = 0
    for (const cell of ownerCells(owner)) {
      const reach = radiusOf(cell.mass) * 0.92
      for (let i = food.length - 1; i >= 0; i--) {
        const pellet = food[i]
        if (hypot(cell.x - pellet.x, cell.y - pellet.y) < reach && canEatPellet(cell, pellet)) {
          food.splice(i, 1)
          if (!pellet.ejected) cleared += 1
          foodDirty = true
        }
      }
    }
    while (cleared > 0 && anyPresent() && food.length < FOOD_COUNT) {
      spawnFoodOne()
      cleared -= 1
    }
    return cleared
  }

  const adoptClientCells = (owner, rows) => {
    cells = cells.filter((c) => Number(c.owner) !== Number(owner))
    const color = humanColor(owner)
    for (const row of cellRowsOf(rows)) {
      const data = Array.isArray(row) ? row : cellRowsOf(row)
      if (!data || data.length < 5) continue
      const mergeLeft = Math.max(0, Number(data[5]) || 0)
      const cell = makeCell({
        x: Number(data[0]),
        y: Number(data[1]),
        vx: Number(data[2]) || 0,
        vy: Number(data[3]) || 0,
        mass: Math.max(1, Number(data[4]) || START_MASS),
        owner: Number(owner),
        color,
        mergeAt: time + mergeLeft,
        id: data[7] ?? undefined,
      })
      cell.merging = !!data[6]
      clampCell(cell)
      cells.push(cell)
    }
    clearFoodUnderOwner(owner)
  }

  const idleGoalOf = (cell) => {
    let pellet = null
    let pelletDist = Infinity
    for (const item of food) {
      const dist = hypot(item.x - cell.x, item.y - cell.y)
      if (dist < pelletDist) {
        pellet = item
        pelletDist = dist
      }
    }
    if (pellet) return { x: pellet.x, y: pellet.y, hunt: null, mode: 'idle' }
    return {
      x: cell.x + Math.cos(time * 0.2 + cell.owner) * 200,
      y: cell.y + Math.sin(time * 0.17 + cell.owner) * 200,
      hunt: null,
      mode: 'idle',
    }
  }

  const fleeGoalOf = (cell) => {
    const myR = radiusOf(cell.mass)
    const threats = []
    for (const other of cells) {
      if (other.owner === cell.owner) continue
      const dist = hypot(other.x - cell.x, other.y - cell.y)
      if (other.mass > cell.mass * EAT_RATIO) threats.push({ cell: other, dist })
    }
    let nearestThreat = null
    let nearestThreatDist = Infinity
    for (const item of threats) {
      if (item.dist < nearestThreatDist) {
        nearestThreat = item.cell
        nearestThreatDist = item.dist
      }
    }
    const fleeRange = nearestThreat ? radiusOf(nearestThreat.mass) + myR + AI_FLEE_PAD : 0
    if (!nearestThreat || nearestThreatDist >= fleeRange) return null
    let fx = 0
    let fy = 0
    for (const item of threats) {
      const range = radiusOf(item.cell.mass) + myR + AI_FLEE_PAD
      if (item.dist > range) continue
      const away = hypot(cell.x - item.cell.x, cell.y - item.cell.y) || 1
      const weight = ((range - item.dist) / range) * item.cell.mass
      fx += ((cell.x - item.cell.x) / away) * weight
      fy += ((cell.y - item.cell.y) / away) * weight
    }
    let dist = hypot(fx, fy)
    if (dist < 0.001) {
      fx = cell.x - nearestThreat.x
      fy = cell.y - nearestThreat.y
      dist = hypot(fx, fy) || 1
    }
    return {
      x: cell.x + (fx / dist) * AI_FLEE_STEP,
      y: cell.y + (fy / dist) * AI_FLEE_STEP,
      hunt: null,
      mode: 'flee',
    }
  }

  const thinkAI = (cell) => {
    if (!cell) return null
    const myR = radiusOf(cell.mass)
    const threats = []
    const preyList = []

    for (const other of cells) {
      if (other.owner === cell.owner) continue
      const dist = hypot(other.x - cell.x, other.y - cell.y)
      if (other.mass > cell.mass * EAT_RATIO) threats.push({ cell: other, dist })
      else if (cell.mass > other.mass * EAT_RATIO && !isSpawnProtected(other.owner)) {
        preyList.push({ cell: other, dist })
      }
    }

    let nearestThreat = null
    let nearestThreatDist = Infinity
    for (const item of threats) {
      if (item.dist < nearestThreatDist) {
        nearestThreat = item.cell
        nearestThreatDist = item.dist
      }
    }

    let prey = null
    let preyDist = Infinity
    let preyScore = Infinity
    for (const item of preyList) {
      if (item.dist > AI_HUNT_RANGE) continue
      let isolation = Infinity
      for (const danger of threats) {
        const gap = hypot(danger.cell.x - item.cell.x, danger.cell.y - item.cell.y)
        if (gap < isolation) isolation = gap
      }
      const score = item.dist - Math.min(isolation, 320) * 0.55
      if (score < preyScore) {
        prey = item.cell
        preyDist = item.dist
        preyScore = score
      }
    }

    const imminent =
      nearestThreat &&
      nearestThreatDist < radiusOf(nearestThreat.mass) + myR + AI_DANGER_PAD
    const canHunt =
      prey && preyDist < AI_HUNT_RANGE && (!imminent || preyDist < nearestThreatDist)
    if (canHunt) return { x: prey.x, y: prey.y, hunt: prey, mode: 'hunt' }

    const flee = fleeGoalOf(cell)
    if (flee) return flee

    return idleGoalOf(cell)
  }

  const holdAIGoal = (cell) => {
    if (cell.aiMode === 'hunt') {
      const hunt = cell.aiHunt
      if (hunt && cells.includes(hunt)) {
        return { x: hunt.x, y: hunt.y, hunt, mode: 'hunt' }
      }
    }
    if (cell.aiMode === 'flee') {
      const flee = fleeGoalOf(cell)
      if (flee) return flee
    }
    return idleGoalOf(cell)
  }

  const resolveAIGoal = (cell) => {
    const desired = thinkAI(cell)
    if (!desired) return null
    if (!cell.aiMode) cell.aiMode = 'idle'

    if (desired.mode === cell.aiMode) {
      cell.aiPending = null
      cell.aiReactAt = 0
      cell.aiHunt = desired.mode === 'hunt' ? desired.hunt : null
      return desired
    }

    if (cell.aiPending !== desired.mode) {
      cell.aiPending = desired.mode
      cell.aiReactAt = time + rand(AI_REACT_MIN, AI_REACT_MAX)
    }
    if (time >= (cell.aiReactAt || 0)) {
      cell.aiMode = desired.mode
      cell.aiPending = null
      cell.aiReactAt = 0
      cell.aiHunt = desired.mode === 'hunt' ? desired.hunt : null
      return desired
    }

    return holdAIGoal(cell)
  }

  const splitWouldBeSafe = (cell, hunt, half) => {
    const halfR = radiusOf(half)
    for (const other of cells) {
      if (other === hunt || other.owner === cell.owner) continue
      if (other.mass <= half * EAT_RATIO) continue
      const reach = radiusOf(other.mass) + halfR + AI_LAUNCH_THREAT_PAD
      if (hypot(other.x - cell.x, other.y - cell.y) < reach) return false
      if (hypot(other.x - hunt.x, other.y - hunt.y) < reach) return false
    }
    return true
  }

  const maybeAILaunch = (cell, goal) => {
    if (!goal?.hunt) return
    const cool = aiLaunchCool.get(cell.owner) ?? 0
    if (cool > 0) return
    if (cell.mass < MIN_SPLIT_MASS * 1.15) return
    const hunt = goal.hunt
    const half = cell.mass / 2
    if (half <= hunt.mass * EAT_RATIO) return
    if (!splitWouldBeSafe(cell, hunt, half)) return
    const dist = hypot(hunt.x - cell.x, hunt.y - cell.y)
    const reach = radiusOf(cell.mass) + AI_LAUNCH_NEAR
    if (dist < reach || dist > AI_LAUNCH_FAR) return
    if (splitCell(cell, hunt.x - cell.x, hunt.y - cell.y)) {
      aiLaunchCool.set(cell.owner, 3.5 + Math.random() * 2.5)
    }
  }

  const noteEat = (cell) => {
    if (Number(cell.owner) !== Number(localOwner)) return
    sfx.eat(cell.mass)
  }

  const handleLocalDeath = () => {
    sfx.die()
    playLockedUntil = performance.now() + 550
    if (scoreQualifies(peakScore, boardEntries) && !naming) showNamePrompt(peakScore)
    if (playing) pause()
  }

  const maintainPop = (dt) => {
    if (playing && localOwner >= 0 && !ownerCells(localOwner).length) {
      if (hadLocalCells) {
        hadLocalCells = false
        handleLocalDeath()
      }
    } else if (localOwner >= 0 && ownerCells(localOwner).length) {
      hadLocalCells = true
    }

    if (isHost) {
      if (cells.some((c) => Number(c.owner) !== localOwner && netSlots[c.owner]?.kind === 'empty')) {
        cells = cells.filter((c) => Number(c.owner) === localOwner || netSlots[c.owner]?.kind !== 'empty')
      }
      for (const [uid, presence] of Object.entries(netPresence)) {
        if (!uid || uid === session?.uid) continue
        const owner = ownerForRemote(uid, presence)
        if (owner < 0 || owner === localOwner) continue
        if (!presence?.playing) {
          remoteDead.add(owner)
          if (ownerCells(owner).length) {
            cells = cells.filter((c) => Number(c.owner) !== Number(owner))
          }
          continue
        }
        const held = netSlots[owner]
        if (held?.kind === 'human' && held.uid && held.uid !== uid && netPresence[held.uid]) {
          continue
        }
        if (held?.kind !== 'human' || held?.uid !== uid) seatHuman(owner, uid)
        const life = Number(presence.life) > 0 ? Number(presence.life) : 1
        const last = remotePlayLife.get(owner) ?? 0
        if (life > last) {
          remotePlayLife.set(owner, life)
          if (!ownerCells(owner).length || remoteDead.has(owner)) spawnHuman(owner)
          else remoteDead.delete(owner)
          continue
        }
        if (ownerCells(owner).length) {
          remoteDead.delete(owner)
          continue
        }
        if (remoteDead.has(owner)) {
          spawnHuman(owner)
          remotePlayLife.set(owner, life)
        }
      }
    }

    if ((isHost || !session) && anyPresent()) {
      for (let owner = 1; owner <= AI_COUNT; owner++) {
        if (!isAIOwner(owner) || owner === localOwner) continue
        if (ownerCells(owner).length) continue
        const due = aiRespawnAt.get(owner)
        if (!due) aiRespawnAt.set(owner, time + AI_RESPAWN_WAIT)
        else if (time >= due) spawnAI(owner)
      }
    }

    for (const [owner, cool] of aiLaunchCool) {
      aiLaunchCool.set(owner, Math.max(0, cool - dt))
    }
  }

  const tickLaunchCool = (dt) => {
    launchCool = Math.max(0, launchCool - dt)
  }

  const localAim = (player) => {
    const pCenter = massCenter(player)
    if (playing && isMobileHud()) {
      if (stick.mag > 0) {
        return {
          x: pCenter.x + stick.nx * STICK_AIM,
          y: pCenter.y + stick.ny * STICK_AIM,
          scale: stick.mag,
        }
      }
      return { x: pCenter.x, y: pCenter.y, scale: 0 }
    }
    return {
      x: pointer.valid ? pointer.x : pCenter.x,
      y: pointer.valid ? pointer.y : pCenter.y,
      scale: 1,
    }
  }

  const steerLocal = (dt) => {
    if (localOwner < 0 || !playing) return
    const player = ownerCells(localOwner)
    const aim = localAim(player)
    const scale = aim.scale * (1 + boost * (EJECT_BOOST - 1))
    for (const cell of player) {
      cell.color = humanColor(localOwner)
      steerCell(cell, aim.x, aim.y, dt, scale)
    }
  }

  const behindSpot = (cell, tx, ty) => {
    let dx = tx - cell.x
    let dy = ty - cell.y
    let dist = hypot(dx, dy)
    if (dist < 1) {
      dx = cell.vx
      dy = cell.vy
      dist = hypot(dx, dy)
    }
    if (dist < 0.001) {
      dx = 1
      dy = 0
    }
    const angle = Math.atan2(-dy, -dx) + rand(-0.35, 0.35)
    const r = radiusOf(cell.mass)
    const out = r + rand(14, 40)
    return {
      fromX: cell.x + Math.cos(angle) * r * 0.6,
      fromY: cell.y + Math.sin(angle) * r * 0.6,
      x: cell.x + Math.cos(angle) * out,
      y: cell.y + Math.sin(angle) * out,
    }
  }

  const ejectBehind = (owner, cell, tx, ty) => {
    const spot = behindSpot(cell, tx, ty)
    return ejectPellet(owner, spot.fromX, spot.fromY, spot.x, spot.y)
  }

  const canEject = (cell) => cell.mass - FOOD_MASS >= EJECT_MIN_MASS

  const syncSplit = () => {
    const next = playing && localOwner >= 0 && ownerCells(localOwner).length > 1
    if (next === split) return
    split = next
    root.classList.toggle('is-split', split)
  }

  const tickEject = (dt) => {
    syncSplit()
    let ejecting = false
    if (ejectHeld && playing && localOwner >= 0) {
      const player = ownerCells(localOwner)
      if (player.length === 1 && canEject(player[0])) {
        ejecting = true
        ejectCarry += dt * EJECT_RATE
        const aim = shootAim(player)
        let shots = 0
        while (ejectCarry >= 1) {
          ejectCarry -= 1
          for (const cell of player) {
            if (!canEject(cell)) continue
            cell.mass -= FOOD_MASS
            ejectBehind(localOwner, cell, aim.x, aim.y)
            shots += 1
          }
        }
        if (shots) {
          sfx.boost()
          if (session && !isHost) pendingEjectSeq += shots
        }
      }
    }
    // Primed so the first frame of a press ejects immediately.
    if (!ejecting) ejectCarry = 1
    boost = damp(boost, ejecting ? 1 : 0, ejecting ? 10 : 4, dt)
    if (boost < 0.001) boost = 0
  }

  const resolveInputOwner = (uid, input) => {
    const fromInput = Number(input?.slot)
    if (Number.isInteger(fromInput) && fromInput >= 0 && fromInput < SLOT_COUNT) return fromInput
    const held = slotOfUid(netSlots, uid)
    if (held >= 0) return held
    return ownerForRemote(uid, netPresence[uid])
  }

  const forgetRemote = (uid) => {
    if (!uid) return
    lastRemoteInput.delete(uid)
    lastAdoptSig.delete(uid)
    lastSplitSeq.delete(uid)
    lastKillSeq.delete(uid)
    lastEjectSeq.delete(uid)
  }

  const ensureHumanSeat = (owner, uid) => {
    if (owner < 0 || owner === localOwner || !uid) return
    if (!netPresence[uid]?.playing) return
    const row = netSlots[owner]
    if (row?.kind === 'human' && row.uid && row.uid !== uid && netPresence[row.uid]) return
    if (row?.kind === 'human' && row.uid === uid) return
    seatHuman(owner, uid)
  }

  const steerRemoteHumans = (dt) => {
    const seen = new Set()
    for (const [uid, input] of Object.entries(netInputs)) {
      if (!uid || !input || uid === session?.uid) continue
      if (!netPresence[uid]?.playing) {
        forgetRemote(uid)
        const held = slotOfUid(netSlots, uid)
        if (held >= 0 && held !== localOwner && netSlots[held]?.uid === uid) {
          cells = cells.filter((c) => Number(c.owner) !== Number(held))
        }
        continue
      }
      const owner = resolveInputOwner(uid, input)
      if (owner < 0 || owner === localOwner || seen.has(owner)) continue
      seen.add(owner)
      ensureHumanSeat(owner, uid)
      lastRemoteInput.set(uid, input)

      const group = ownerCells(owner)
      if (!group.length) spawnHuman(owner)
      const packed = cellRowsOf(input.cells)
      const splitSeq = Number(input.splitSeq) || 0
      const prevSplit = lastSplitSeq.get(uid) || 0
      const prevCount = ownerCells(owner).length
      if (packed.length) {
        const sig = `${packed.length}:${splitSeq}:${Math.round(Number(input.cx) || 0)}:${Math.round(Number(input.cy) || 0)}:${packed
          .map((r) => `${Math.round(Number(r?.[4]) || 0)}:${Math.round((Number(r?.[5]) || 0) * 10)}`)
          .join('|')}`
        if (lastAdoptSig.get(uid) !== sig) {
          adoptClientCells(owner, packed)
          lastAdoptSig.set(uid, sig)
        }
      } else {
        const live = ownerCells(owner)
        if (live.length) {
          const hasPos = Number.isFinite(input.cx) && Number.isFinite(input.cy)
          if (hasPos && live.length === 1) {
            live[0].x = input.cx
            live[0].y = input.cy
            if (Number.isFinite(input.vx)) live[0].vx = input.vx
            if (Number.isFinite(input.vy)) live[0].vy = input.vy
            clampCell(live[0])
          } else if (hasPos) {
            const com = massCenter(live)
            const dx = input.cx - com.x
            const dy = input.cy - com.y
            for (const cell of live) {
              cell.x += dx
              cell.y += dy
              clampCell(cell)
            }
          } else {
            for (const cell of live) steerCell(cell, input.x, input.y, dt)
          }
        }
      }
      if (splitSeq && splitSeq !== prevSplit) {
        lastSplitSeq.set(uid, splitSeq)
        // Client may publish a stale pre-split pack; ensure the host still launches.
        if (ownerCells(owner).length <= prevCount) {
          launchOwner(owner, input.x, input.y)
        }
      }
      const ejectSeq = Number(input.ejectSeq) || 0
      const knownEject = lastEjectSeq.has(uid)
      const prevEject = lastEjectSeq.get(uid) || 0
      if (!knownEject || ejectSeq !== prevEject) {
        lastEjectSeq.set(uid, ejectSeq)
        const ejectors = knownEject ? ownerCells(owner) : []
        const count = ejectors.length ? Math.min(EJECT_SEQ_MAX, ejectSeq - prevEject) : 0
        for (let n = 0; n < count; n++) {
          ejectBehind(owner, ejectors[n % ejectors.length], input.x, input.y)
        }
      }
      const killSeq = Number(input.killSeq) || 0
      if (killSeq && killSeq !== lastKillSeq.get(uid)) {
        cells = cells.filter((c) => Number(c.owner) !== Number(owner))
        lastKillSeq.set(uid, killSeq)
      }
    }
  }

  const steerAI = (dt) => {
    for (let owner = 1; owner <= AI_COUNT; owner++) {
      if (!isAIOwner(owner) || owner === localOwner) continue
      for (const cell of ownerCells(owner)) {
        const goal = resolveAIGoal(cell)
        if (!goal) continue
        maybeAILaunch(cell, goal)
        steerCell(cell, goal.x, goal.y, dt)
      }
    }
  }

  const followCamera = (dt) => {
    const follow = localOwner >= 0 ? massCenter(ownerCells(localOwner)) : { x: 0, y: 0, mass: 0 }
    if (playing && follow.mass) {
      const camRate = reduceMotion ? 18 : 5.2
      camera.x = damp(camera.x, follow.x, camRate, dt)
      camera.y = damp(camera.y, follow.y, camRate, dt)
      const landscape = viewW > viewH && isMobileHud()
      const coverFloor = landscape ? 0.58 : 0.42
      const zMin = landscape ? 0.32 : 0.42
      const cover = Math.max(radiusOf(follow.mass) * 9.5, Math.min(viewW, viewH) * coverFloor)
      const z = clamp(Math.min(viewW, viewH) / (cover * 2.15), zMin, 1)
      camera.zoom = reduceMotion ? z : damp(camera.zoom, z, 2.4, dt)
      return
    }
    if (!playing) {
      const tx = WORLD / 2 + Math.sin(time * 0.08) * 520
      const ty = WORLD / 2 + Math.cos(time * 0.06) * 380
      const camRate = reduceMotion ? 0.8 : 0.55
      camera.x = damp(camera.x, tx, camRate, dt)
      camera.y = damp(camera.y, ty, camRate, dt)
      camera.zoom = damp(camera.zoom, 0.78, 1.2, dt)
    }
  }

  const publishHost = (now) => {
    if (!isHost || !session) return
    if (now - lastCellPub >= CELL_PUB_MS) {
      lastCellPub = now
      session.publishCells({ t: time, cells: packCells(cells) })
    }
    if (foodDirty || now - lastFoodPub >= FOOD_PUB_MS) {
      lastFoodPub = now
      foodDirty = false
      session.publishFood(packFood(food))
    }
  }

  const publishInput = (now, force = false) => {
    if (!session || isHost || !playing || localOwner < 0) return
    if (!force && now - lastInputWrite < INPUT_PUB_MS) return
    lastInputWrite = now
    const player = ownerCells(localOwner)
    const aim = localAim(player)
    const center = massCenter(player)
    const payload = {
      x: aim.x,
      y: aim.y,
      slot: localOwner,
      splitSeq: pendingSplitSeq,
      killSeq: pendingKillSeq,
      ejectSeq: pendingEjectSeq,
    }
    if (center.mass) {
      payload.cx = center.x
      payload.cy = center.y
      payload.vx = player[0]?.vx || 0
      payload.vy = player[0]?.vy || 0
      payload.mass = center.mass
      payload.cells = player.map((c) => [
        Math.round(c.x * 10) / 10,
        Math.round(c.y * 10) / 10,
        Math.round(c.vx * 10) / 10,
        Math.round(c.vy * 10) / 10,
        Math.round(c.mass * 10) / 10,
        Math.round(Math.max(0, (c.mergeAt || 0) - time) * 100) / 100,
        c.merging ? 1 : 0,
        c.id ?? null,
      ])
    }
    session.writeInput(payload)
  }

  const reapGoneHumans = () => {
    if (!isHost || !session) return
    let changed = false
    const next = { ...netSlots }
    for (let owner = 0; owner < SLOT_COUNT; owner++) {
      const slot = next[owner]
      if (slot?.kind !== 'human') continue
      if (slot.uid && slot.uid === session.uid) continue
      if (owner === localOwner) continue
      if (slot.uid && netPresence[slot.uid]) continue
      if (slot.uid) forgetRemote(slot.uid)
      next[owner] = owner === EXTRA_SLOT ? { kind: 'empty' } : { kind: 'ai' }
      remotePlayLife.delete(owner)
      remoteDead.delete(owner)
      changed = true
    }
    if (changed) session.writeSlots(next)
  }

  const update = (dt, now) => {
    syncTheme()
    refreshPointer()
    tickLaunchCool(dt)
    tickEject(dt)
    const simulating = !session || (hostKnown && isHost)
    if (simulating) {
      time += dt
      syncArena()
      maintainPop(dt)
      steerLocal(dt)
      steerRemoteHumans(dt)
      steerAI(dt)
      eatFood()
      tickMergePull(dt)
      for (let n = 0; n < 8 && resolveMoving(); n++) {
        /* merge / eat can shift indices; repeat a few times */
      }
      for (const cell of cells) tickStretch(cell, dt)
      if (isHost) {
        publishHost(now)
        reapGoneHumans()
      }
    } else {
      time += dt
      syncRemoteCellsFromBuffer(dt)
      if (playing && localOwner >= 0) {
        steerLocal(dt)
        eatFoodForOwner(localOwner)
        tickMergePull(dt)
        for (let n = 0; n < 4 && resolveMovingOwn(); n++) {
          /* local eat / merge for own cells */
        }
        for (const cell of ownerCells(localOwner)) tickStretch(cell, dt)
        if (hadLocalCells && !ownerCells(localOwner).length) {
          hadLocalCells = false
          handleLocalDeath()
        } else if (ownerCells(localOwner).length) {
          hadLocalCells = true
        }
      }
      publishInput(now)
    }

    const player = localOwner >= 0 ? ownerCells(localOwner) : []
    tickMoveHeading(dt, player)
    followCamera(dt)
    if (playing) syncStats()
    syncLiveCount()
  }

  const tickStartMagnet = (dt) => {
    if (!startBlob) return
    let targetX = 0
    let targetY = 0
    const magnetOn = !playing && !naming && !reduceMotion && window.matchMedia('(hover: hover)').matches
    if (magnetOn) {
      const rect = startBlob.getBoundingClientRect()
      const cx = rect.left + rect.width / 2 - startMagnet.x
      const cy = rect.top + rect.height / 2 - startMagnet.y
      const dx = mouse.x - cx
      const dy = mouse.y - cy
      const dist = hypot(dx, dy) || 1
      const proximity = Math.max(0, 1 - dist / 220)
      const force = 12 * proximity * proximity
      targetX = (dx / dist) * force
      targetY = (dy / dist) * force
    }
    startMagnet.x = damp(startMagnet.x, targetX, 8, dt)
    startMagnet.y = damp(startMagnet.y, targetY, 8, dt)
    startBlob.style.setProperty('--magnet-x', `${startMagnet.x.toFixed(2)}px`)
    startBlob.style.setProperty('--magnet-y', `${startMagnet.y.toFixed(2)}px`)
  }

  const drawGrid = () => {
    const left = camera.x - viewW / 2 / camera.zoom
    const top = camera.y - viewH / 2 / camera.zoom
    const right = camera.x + viewW / 2 / camera.zoom
    const bottom = camera.y + viewH / 2 / camera.zoom
    const x0 = Math.floor(left / GRID) * GRID
    const y0 = Math.floor(top / GRID) * GRID

    ctx.beginPath()
    for (let x = x0; x <= right; x += GRID) {
      ctx.moveTo(x, top)
      ctx.lineTo(x, bottom)
    }
    for (let y = y0; y <= bottom; y += GRID) {
      ctx.moveTo(left, y)
      ctx.lineTo(right, y)
    }
    ctx.strokeStyle = theme.text
    ctx.globalAlpha = 0.08
    ctx.lineWidth = 1 / camera.zoom
    ctx.stroke()

    ctx.globalAlpha = 0.22
    ctx.strokeRect(0, 0, WORLD, WORLD)
    ctx.globalAlpha = 1
  }

  const drawPellet = (item) => {
    const wobble = reduceMotion || isMobileHud() ? 1 : 1 + Math.sin(time * 2.1 + item.phase) * 0.08
    const r = radiusOf(item.mass) * wobble
    let x = item.x
    let y = item.y
    if (item.bornAt != null && !reduceMotion) {
      const t = clamp((time - item.bornAt) / EJECT_SLIDE, 0, 1)
      if (t < 1) {
        const ease = 1 - (1 - t) * (1 - t)
        x = item.fromX + (item.x - item.fromX) * ease
        y = item.fromY + (item.y - item.fromY) * ease
      }
    }
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = item.color || theme.accent
    ctx.globalAlpha = 0.42
    ctx.fill()
    ctx.globalAlpha = 1
  }

  const drawCell = (cell) => {
    const r = radiusOf(cell.mass)
    const stretch = cell.stretch || 0
    ctx.save()
    ctx.translate(cell.x, cell.y)
    ctx.rotate(cell.angle || 0)
    ctx.scale(1 + stretch, 1 - stretch * 0.52)
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fillStyle = cell.color
    ctx.fill()
    ctx.restore()
  }

  const drawRobotIcon = (size, eyeColor) => {
    const s = size
    ctx.fillStyle = theme.bg
    ctx.beginPath()
    ctx.arc(0, -s * 0.58, s * 0.09, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillRect(-s * 0.035, -s * 0.54, s * 0.07, s * 0.18)
    const w = s * 0.72
    const h = s * 0.58
    const r = s * 0.12
    ctx.beginPath()
    ctx.moveTo(-w / 2 + r, -h / 2)
    ctx.lineTo(w / 2 - r, -h / 2)
    ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r)
    ctx.lineTo(w / 2, h / 2 - r)
    ctx.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2)
    ctx.lineTo(-w / 2 + r, h / 2)
    ctx.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r)
    ctx.lineTo(-w / 2, -h / 2 + r)
    ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = eyeColor
    ctx.beginPath()
    ctx.arc(-s * 0.16, -s * 0.02, s * 0.08, 0, Math.PI * 2)
    ctx.arc(s * 0.16, -s * 0.02, s * 0.08, 0, Math.PI * 2)
    ctx.fill()
  }

  const drawCrownIcon = (size) => {
    const s = size
    ctx.beginPath()
    ctx.moveTo(-s * 0.5, -s * 0.3)
    ctx.lineTo(-s * 0.35, s * 0.24)
    ctx.lineTo(s * 0.35, s * 0.24)
    ctx.lineTo(s * 0.5, -s * 0.3)
    ctx.lineTo(s * 0.25, -s * 0.1)
    ctx.lineTo(0, -s * 0.48)
    ctx.lineTo(-s * 0.25, -s * 0.1)
    ctx.closePath()
    ctx.fill()
    ctx.fillRect(-s * 0.32, s * 0.3, s * 0.64, s * 0.1)
  }

  const heaviestCell = () => {
    let best = null
    for (const cell of cells) {
      if (!best || cell.mass > best.mass) best = cell
    }
    return best
  }

  const drawCellBadges = (cell, leader) => {
    const r = radiusOf(cell.mass)
    const aiBadge = isAIOwner(cell.owner) && Number(cell.owner) !== Number(localOwner)
    if (aiBadge) {
      const size = Math.max(5, r * 0.3)
      ctx.save()
      ctx.translate(cell.x, cell.y)
      ctx.globalAlpha = 0.84
      drawRobotIcon(size, cell.color)
      ctx.restore()
    }
    if (playing && cell === leader) {
      const size = Math.max(6, r * 0.34)
      const lift = aiBadge ? r * 0.42 : 0
      ctx.save()
      ctx.translate(cell.x, cell.y - lift)
      ctx.globalAlpha = 0.78
      ctx.fillStyle = theme.bg
      drawCrownIcon(size)
      ctx.restore()
    }
  }

  const tickMoveHeading = (dt, player) => {
    const steering = playing && isMobileHud() && stick.mag > 0 && player.length
    if (steering) {
      const target = Math.atan2(stick.ny, stick.nx)
      if (heading.alpha < 0.05) heading.angle = target
      else heading.angle = dampAngle(heading.angle, target, 16, dt)
      heading.alpha = damp(heading.alpha, 1, 14, dt)
      return
    }
    heading.alpha = damp(heading.alpha, 0, 12, dt)
    if (heading.alpha < 0.01) heading.alpha = 0
  }

  const drawHeadingChevron = (color) => {
    const size = 3.6 / camera.zoom
    ctx.beginPath()
    ctx.moveTo(-size * 0.22, -size * 0.62)
    ctx.lineTo(size * 0.38, 0)
    ctx.lineTo(-size * 0.22, size * 0.62)
    ctx.strokeStyle = color
    ctx.lineWidth = 1.05 / camera.zoom
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke()
  }

  const drawMoveHeading = () => {
    if (heading.alpha < 0.02) return
    const player = ownerCells(localOwner)
    if (!player.length) return
    ctx.save()
    ctx.globalAlpha = 0.82 * heading.alpha
    for (const blob of player) {
      const r = radiusOf(blob.mass)
      const orbit = r * (1 + (blob.stretch || 0)) + 7 / camera.zoom
      ctx.save()
      ctx.translate(
        blob.x + Math.cos(heading.angle) * orbit,
        blob.y + Math.sin(heading.angle) * orbit,
      )
      ctx.rotate(heading.angle)
      drawHeadingChevron(blob.color)
      ctx.restore()
    }
    ctx.restore()
  }

  const drawMergeGoo = (a, b) => {
    const ra = radiusOf(a.mass)
    const rb = radiusOf(b.mass)
    ctx.fillStyle = a.color
    ctx.beginPath()
    ctx.arc(a.x, a.y, ra, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(b.x, b.y, rb, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    if (metaballPath(ctx, a.x, a.y, ra, b.x, b.y, rb)) ctx.fill()
  }

  const drawEnemyArrows = (leader) => {
    if (!playing) return
    const pad = 18
    const insetW = viewW / 2 - pad
    const insetH = viewH / 2 - pad
    const size = 5.25
    const seen = new Set()
    const leaderOwner = leader && leader.owner !== localOwner ? leader.owner : null

    for (const cell of cells) {
      if (cell.owner === localOwner || seen.has(cell.owner)) continue
      seen.add(cell.owner)
      const group = massCenter(ownerCells(cell.owner))
      const sx = (group.x - camera.x) * camera.zoom
      const sy = (group.y - camera.y) * camera.zoom
      const r = radiusOf(group.mass) * camera.zoom
      if (Math.abs(sx) + r < viewW / 2 - 10 && Math.abs(sy) + r < viewH / 2 - 10) continue

      let t = Infinity
      if (sx !== 0) t = Math.min(t, insetW / Math.abs(sx))
      if (sy !== 0) t = Math.min(t, insetH / Math.abs(sy))
      if (!Number.isFinite(t) || t >= 1) continue

      ctx.save()
      ctx.translate(viewW / 2 + sx * t, viewH / 2 + sy * t)
      ctx.globalAlpha = 0.42
      if (cell.owner === leaderOwner) {
        ctx.fillStyle = cell.color
        ctx.globalAlpha = 0.85
        drawCrownIcon(16)
      } else {
        ctx.rotate(Math.atan2(sy, sx))
        ctx.beginPath()
        ctx.moveTo(-size * 0.4, -size * 0.72)
        ctx.lineTo(size * 0.58, 0)
        ctx.lineTo(-size * 0.4, size * 0.72)
        ctx.strokeStyle = cell.color
        ctx.lineWidth = 1.2
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  const draw = () => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, viewW, viewH)
    ctx.fillStyle = theme.bg
    ctx.fillRect(0, 0, viewW, viewH)

    ctx.save()
    ctx.translate(viewW / 2, viewH / 2)
    ctx.scale(camera.zoom, camera.zoom)
    ctx.translate(-camera.x, -camera.y)

    drawGrid()
    const foodPad = 28
    const foodLeft = camera.x - viewW / 2 / camera.zoom - foodPad
    const foodTop = camera.y - viewH / 2 / camera.zoom - foodPad
    const foodRight = camera.x + viewW / 2 / camera.zoom + foodPad
    const foodBottom = camera.y + viewH / 2 / camera.zoom + foodPad
    for (const item of food) {
      if (item.x < foodLeft || item.x > foodRight || item.y < foodTop || item.y > foodBottom) continue
      drawPellet(item)
    }

    const others = cells.filter((c) => Number(c.owner) !== Number(localOwner))
    const mine = cells.filter((c) => Number(c.owner) === Number(localOwner))
    others.sort((a, b) => a.mass - b.mass)
    mine.sort((a, b) => a.mass - b.mass)
    const leader = heaviestCell()

    const goo = new Set()
    const drawGroup = (group) => {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]
          const b = group[j]
          if (!sameOwnerMergeReady(a, b)) continue
          const dist = hypot(b.x - a.x, b.y - a.y)
          const span = radiusOf(a.mass) + radiusOf(b.mass)
          if (dist > span * (a.merging && b.merging ? 1.24 : MERGE_TOUCH)) continue
          drawMergeGoo(a, b)
          goo.add(a)
          goo.add(b)
        }
      }
      for (const cell of group) {
        if (!goo.has(cell)) drawCell(cell)
        drawCellBadges(cell, leader)
      }
    }

    drawGroup(others)
    drawGroup(mine)
    drawMoveHeading()

    ctx.restore()
    drawEnemyArrows(leader)
  }

  const tick = (now) => {
    if (!running) return
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016)
    last = now
    if (document.hidden && !isHost) {
      rafId = requestAnimationFrame(tick)
      return
    }
    update(dt, now)
    if (!document.hidden) {
      tickStartMagnet(dt)
      draw()
    }
    rafId = requestAnimationFrame(tick)
  }

  const armHostTimer = () => {
    if (hostTimer) return
    hostTimer = window.setInterval(() => {
      if (!running || !isHost || !document.hidden) return
      const now = performance.now()
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016)
      last = now
      update(dt, now)
    }, 50)
  }

  const shootAim = (player) => {
    if (!isMobileHud()) return pointer.valid ? pointer : massCenter(player)
    let nx = stick.mag > 0 ? stick.nx : stick.lastNx
    let ny = stick.mag > 0 ? stick.ny : stick.lastNy
    if (hypot(nx, ny) < 0.01) {
      const biggest = player.reduce((a, b) => (a.mass >= b.mass ? a : b))
      const v = hypot(biggest.vx, biggest.vy)
      if (v > 8) {
        nx = biggest.vx / v
        ny = biggest.vy / v
      } else {
        nx = 1
        ny = 0
      }
    }
    const center = massCenter(player)
    return { x: center.x + nx * 400, y: center.y + ny * 400 }
  }

  const tryLaunch = () => {
    if (!playing || launchCool > 0 || localOwner < 0) return
    const player = ownerCells(localOwner)
    if (!player.length) return
    const aim = shootAim(player)
    pendingSplitSeq += 1
    if (launchOwner(localOwner, aim.x, aim.y)) {
      launchCool = 0.42
      sfx.shoot()
    }
    if (!isHost) publishInput(performance.now(), true)
  }

  const onPointerMove = (e) => {
    if (!running) return
    mouse.x = e.clientX
    mouse.y = e.clientY
    mouse.valid = true
    if (playing && isMobileHud()) {
      if (stick.id === e.pointerId) moveStick(e.clientX, e.clientY)
      return
    }
    if (playing) setPointer(e.clientX, e.clientY)
  }

  const inShootCorner = (p) =>
    p.x <= Math.min(SHOOT_CORNER, viewW * 0.34) &&
    p.y >= viewH - Math.min(SHOOT_CORNER, viewH * 0.34)

  const flashShoot = () => {
    if (!shootBtn) return
    shootBtn.classList.add('is-pressed')
    window.setTimeout(() => shootBtn.classList.remove('is-pressed'), 140)
  }

  const setEjectHeld = (on) => {
    ejectHeld = on
    ejectBtn?.classList.toggle('is-pressed', on)
  }

  const onPointerDown = (e) => {
    if (!running || !playing) return
    if (e.target?.closest?.('button')) return
    if (isMobileHud()) {
      const p = localPoint(e.clientX, e.clientY)
      if (inShootCorner(p)) {
        flashShoot()
        tryLaunch()
        return
      }
      if (p.x < viewW * STICK_ZONE || stick.id != null) return
      stick.id = e.pointerId
      showStick(e.clientX, e.clientY)
      return
    }
    setPointer(e.clientX, e.clientY)
    if (e.pointerType === 'mouse' && e.button === 0) setEjectHeld(true)
    tap.id = e.pointerId
    tap.t = e.timeStamp
    tap.x = e.clientX
    tap.y = e.clientY
  }

  const onPointerUp = (e) => {
    if (!running || !playing) return
    if (isMobileHud()) {
      if (stick.id === e.pointerId) hideStick()
      return
    }
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) setEjectHeld(false)
    if (tap.id !== e.pointerId) return
    const dt = e.timeStamp - tap.t
    const dist = hypot(e.clientX - tap.x, e.clientY - tap.y)
    tap.id = null
    if (e.target?.closest?.('button')) return
    if (e.pointerType !== 'mouse' && dt <= TAP_MS && dist <= TAP_DIST) tryLaunch()
  }

  const onKeyDown = (e) => {
    if (!running || !playing) return
    if (e.code !== 'Space' && e.key !== ' ') return
    e.preventDefault()
    if (e.repeat) return
    tryLaunch()
  }

  const observer = new ResizeObserver(resize)

  const syncBoardChevron = () => {
    boardWrap?.classList.toggle('is-scrolled', (boardEl?.scrollTop ?? 0) > 1)
  }

  const renderBoard = (entries) => {
    boardEntries = entries
    if (!boardEl) return
    const rows = []
    for (let i = 0; i < LEADERBOARD_SIZE; i++) {
      const entry = entries[i]
      if (entry) {
        rows.push(
          `<li><span class="play-leaderboard-rank">${i + 1}</span><span class="play-leaderboard-name">${escapeHtml(entry.name)}</span><span class="play-leaderboard-score">${entry.score}</span></li>`,
        )
      } else {
        rows.push(
          `<li class="is-empty"><span class="play-leaderboard-rank">${i + 1}</span><span class="play-leaderboard-name">—</span><span class="play-leaderboard-score"></span></li>`,
        )
      }
    }
    boardEl.innerHTML = rows.join('')
    syncBoardChevron()
  }

  const showNamePrompt = (score) => {
    naming = true
    pendingNameScore = score
    welcome.classList.add('is-naming')
    if (nameScoreEl) nameScoreEl.textContent = String(Math.round(score))
    if (nameInput) nameInput.value = ''
  }

  const hideNamePrompt = () => {
    naming = false
    pendingNameScore = 0
    welcome.classList.remove('is-naming')
    if (nameInput) nameInput.value = ''
  }

  const applySlots = (next) => {
    const incoming = { ...(next || defaultSlots()) }
    const prev = netSlots
    let restored = false
    if (!emptyLobby) {
      for (let owner = 0; owner < SLOT_COUNT; owner++) {
        const before = prev[owner]
        const after = incoming[owner]
        if (before?.kind !== 'human' || !before.uid) continue
        if (after?.kind === 'human') continue
        const stillHere =
          (owner === localOwner && session?.uid && before.uid === session.uid) ||
          !!netPresence[before.uid]
        if (!stillHere) continue
        incoming[owner] = { kind: 'human', uid: before.uid, at: Date.now() }
        restored = true
      }
      if (restored && isHost && session) session.writeSlots(incoming)
    }
    netSlots = incoming
    syncMapFull()
    if (!isHost || !slotDiffEnabled) return
    for (let owner = 0; owner < SLOT_COUNT; owner++) {
      const before = prev[owner] || { kind: owner === EXTRA_SLOT ? 'empty' : 'ai' }
      const after = incoming[owner] || before
      if (before.kind === after.kind && before.uid === after.uid) continue
      remotePlayLife.delete(owner)
      remoteDead.delete(owner)
      if (after.kind === 'human' && before.kind !== 'human') {
        if (owner === localOwner && (ownerCells(owner).length || !playing)) continue
        if (before.kind === 'ai') replaceAIWithHuman(owner)
        else spawnHuman(owner)
        continue
      }
      if (before.kind === 'human' && after.kind !== 'human') {
        if (owner === localOwner) continue
        if (before.uid && netPresence[before.uid]) continue
        cells = cells.filter((c) => Number(c.owner) !== Number(owner))
        if (after.kind === 'ai' && anyPresent()) spawnAI(owner)
      }
    }
  }

  const pairByNear = (prev, next) => {
    if (prev.length !== next.length) return null
    const used = new Set()
    const pairs = []
    for (const a of prev) {
      let best = -1
      let bestD = Infinity
      for (let i = 0; i < next.length; i++) {
        if (used.has(i)) continue
        const d = hypot(a.x - next[i].x, a.y - next[i].y)
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      if (best < 0) return null
      used.add(best)
      pairs.push([a, next[best]])
    }
    return pairs
  }

  const cloneCell = (c) => ({ ...c })

  const lerpNum = (a, b, t) => a + (b - a) * t

  const lerpCell = (a, b, t) => {
    const angleDiff = wrapAngle((b.angle || 0) - (a.angle || 0))
    return {
      id: b.id,
      x: lerpNum(a.x, b.x, t),
      y: lerpNum(a.y, b.y, t),
      vx: lerpNum(a.vx || 0, b.vx || 0, t),
      vy: lerpNum(a.vy || 0, b.vy || 0, t),
      mass: lerpNum(a.mass, b.mass, t),
      owner: b.owner,
      color: t < 0.5 ? a.color : b.color,
      mergeAt: b.mergeAt,
      stretch: lerpNum(a.stretch || 0, b.stretch || 0, t),
      angle: wrapAngle((a.angle || 0) + angleDiff * t),
      merging: t < 0.5 ? !!a.merging : !!b.merging,
      phase: a.phase ?? 0,
      wobble: a.wobble ?? 1,
    }
  }

  const pullCell = (cell, incoming, rate, dt = SNAP_DT) => {
    cell.x = damp(cell.x, incoming.x, rate, dt)
    cell.y = damp(cell.y, incoming.y, rate, dt)
    cell.vx = damp(cell.vx || 0, incoming.vx || 0, rate, dt)
    cell.vy = damp(cell.vy || 0, incoming.vy || 0, rate, dt)
    cell.mass = damp(cell.mass, incoming.mass, rate, dt)
    cell.mergeAt = incoming.mergeAt
    cell.stretch = damp(cell.stretch || 0, incoming.stretch || 0, rate, dt)
    cell.angle = dampAngle(cell.angle || 0, incoming.angle || 0, rate, dt)
    cell.merging = incoming.merging
    cell.color = incoming.color
    cell.owner = incoming.owner
    cell.id = incoming.id
  }

  const blendOwnerGroup = (prev, next, rate, dt = SNAP_DT) => {
    const pairs = pairByNear(prev, next)
    if (!pairs) return next.map(cloneCell)
    for (const [cell, incoming] of pairs) pullCell(cell, incoming, rate, dt)
    return pairs.map(([cell]) => cell)
  }

  const remoteOnly = (list) =>
    list.filter((c) => (localOwner < 0 || Number(c.owner) !== Number(localOwner)) && !eatenCells.has(c.id))

  const lerpSnapCells = (fromCells, toCells, alpha) => {
    const fromR = remoteOnly(fromCells)
    const toR = remoteOnly(toCells)
    const owners = new Set()
    for (const c of fromR) owners.add(Number(c.owner))
    for (const c of toR) owners.add(Number(c.owner))
    const out = []
    for (const owner of owners) {
      const prev = fromR.filter((c) => Number(c.owner) === Number(owner))
      const next = toR.filter((c) => Number(c.owner) === Number(owner))
      if (!next.length) continue
      if (!prev.length) {
        out.push(...next.map(cloneCell))
        continue
      }
      const pairs = pairByNear(prev, next)
      if (!pairs) {
        out.push(...next.map(cloneCell))
        continue
      }
      for (const [a, b] of pairs) out.push(lerpCell(a, b, alpha))
    }
    return out
  }

  const sampleRemoteCells = (renderT, dt) => {
    if (!cellSnapBuffer.length) return []
    let older = null
    let newer = null
    for (let i = 0; i < cellSnapBuffer.length; i++) {
      const snap = cellSnapBuffer[i]
      if (snap.t <= renderT) older = snap
      if (snap.t >= renderT) {
        newer = snap
        break
      }
    }
    if (!older && newer) return remoteOnly(newer.cells).map(cloneCell)
    if (older && !newer) {
      const past = Math.min(EXTRAP_LIMIT, Math.max(0, renderT - older.t))
      const target = remoteOnly(older.cells).map((c) => {
        const cell = cloneCell(c)
        cell.x += (cell.vx || 0) * past
        cell.y += (cell.vy || 0) * past
        return cell
      })
      const prevRemotes = remoteOnly(cells)
      if (!prevRemotes.length) return target
      const owners = new Set(target.map((c) => Number(c.owner)))
      const out = []
      for (const owner of owners) {
        out.push(
          ...blendOwnerGroup(
            prevRemotes.filter((c) => Number(c.owner) === Number(owner)),
            target.filter((c) => Number(c.owner) === Number(owner)),
            REMOTE_SNAP_RATE,
            dt,
          ),
        )
      }
      return out
    }
    if (!older || !newer) return []
    if (older.t === newer.t) return remoteOnly(newer.cells).map(cloneCell)
    const alpha = clamp((renderT - older.t) / (newer.t - older.t), 0, 1)
    return lerpSnapCells(older.cells, newer.cells, alpha)
  }

  const syncRemoteCellsFromBuffer = (dt) => {
    // Capture locals before sampling — extrapolation may mutate remote refs in `cells`.
    const locals =
      playing && localOwner >= 0
        ? cells.filter((c) => Number(c.owner) === Number(localOwner))
        : []
    const now = performance.now()
    for (const [id, until] of eatenCells) if (now >= until) eatenCells.delete(id)
    const remotes = sampleRemoteCells(time - INTERP_DELAY, dt)
    for (const cell of remotes) clampCell(cell)
    cells = remotes.concat(locals)
  }

  const applyRemoteCells = (payload) => {
    if (isHost) return
    if (!payload) {
      cellSnapBuffer = []
      cells = playing && localOwner >= 0 ? cells.filter((c) => Number(c.owner) === Number(localOwner)) : []
      return
    }
    if (typeof payload.t === 'number') {
      const delta = payload.t - time
      time = payload.t
      // Keep local merge timers relative when host clock snaps.
      if (playing && localOwner >= 0 && Math.abs(delta) > 0.01) {
        for (const c of cells) {
          if (Number(c.owner) === Number(localOwner)) c.mergeAt = (c.mergeAt || 0) + delta
        }
      }
    }
    const incoming = unpackCells(payload.cells || payload)
    const snapT = typeof payload.t === 'number' ? payload.t : time
    const last = cellSnapBuffer[cellSnapBuffer.length - 1]
    if (!last || snapT >= last.t) {
      cellSnapBuffer.push({ t: snapT, cells: incoming.map((c) => ({ ...c })) })
      while (cellSnapBuffer.length > MAX_SNAP_BUFFER) cellSnapBuffer.shift()
    }

    // Client is authoritative for own cells; only bootstrap from host when empty.
    if (playing && localOwner >= 0) {
      const prevLocal = cells.filter((c) => Number(c.owner) === Number(localOwner))
      if (!prevLocal.length) {
        const incomingLocal = incoming.filter((c) => Number(c.owner) === Number(localOwner))
        if (incomingLocal.length) {
          cells = remoteOnly(cells).concat(incomingLocal.map((c) => ({ ...c })))
          adoptLocalSpawn(massCenter(incomingLocal))
        }
      }
    }
  }

  const applyRemoteFood = (payload) => {
    if (isHost) return
    if (!payload) {
      food = []
      return
    }
    const next = unpackFood(payload, FOOD_PALETTE)
    if (food.length === next.length && food.length) {
      for (let i = 0; i < food.length; i++) {
        food[i].x = next[i].x
        food[i].y = next[i].y
        food[i].ci = next[i].ci
        food[i].color = next[i].color
        food[i].mass = next[i].mass
      }
      return
    }
    food = next
  }

  const ensureLocalSpawn = () => {
    if (localOwner < 0) return
    spawnHuman(localOwner)
  }

  const PLAY_CLAIM_MS = 15000

  const withTimeout = (promise, ms, label) =>
    Promise.race([
      promise,
      new Promise((_, reject) => {
        window.setTimeout(() => reject(new Error(label)), ms)
      }),
    ])

  const resumePlay = () => {
    playing = true
    playLife += 1
    session?.writePresence({ playing: true, life: playLife, slot: localOwner >= 0 ? localOwner : null })
    ensureLocalSpawn()
    if (!isHost) publishInput(performance.now(), true)
    root.classList.add('is-playing')
    startMagnet.x = 0
    startMagnet.y = 0
    startBlob?.style.setProperty('--magnet-x', '0px')
    startBlob?.style.setProperty('--magnet-y', '0px')
    startBtn?.blur()
    root.dispatchEvent(new Event('playchange', { bubbles: true }))
  }

  const beginPlay = async () => {
    if (!running || playing || naming || claiming) return
    if (performance.now() < playLockedUntil) return
    sfx.unlock()
    if (
      localOwner >= 0 &&
      isHumanOwner(localOwner) &&
      (!session?.uid || netSlots[localOwner]?.uid === session.uid)
    ) {
      resumePlay()
      return
    }
    claiming = true
    startBtn?.classList.add('is-busy')
    try {
      session = (await withTimeout(sessionReady, PLAY_CLAIM_MS, 'session timeout')) || session
      if (!running || !session) {
        setPlayError("couldn't connect — try again")
        return
      }
      const result = await withTimeout(session.claimSlot(localOwner), PLAY_CLAIM_MS, 'claim timeout')
      if (!running) return
      if (result.full) {
        setMapFull(true)
        return
      }
      setMapFull(false)
      localOwner = result.slot
      netSlots = { ...netSlots, [localOwner]: { kind: 'human', uid: session.uid, at: Date.now() } }
      cells = cells.filter((c) => Number(c.owner) !== Number(localOwner))
      aiRespawnAt.delete(localOwner)
      aiLaunchCool.delete(localOwner)
      hadLocalCells = false
      resumePlay()
    } catch {
      setPlayError("couldn't join — try again")
    } finally {
      claiming = false
      startBtn?.classList.remove('is-busy')
    }
  }

  const pause = () => {
    if (!running || !playing) return
    playing = false
    hadLocalCells = false
    if (localOwner >= 0) cells = cells.filter((c) => Number(c.owner) !== Number(localOwner))
    resetStatsDisplay(0, 0)
    session?.writePresence({ playing: false })
    root.classList.remove('is-playing')
    tap.id = null
    setEjectHeld(false)
    boost = 0
    syncSplit()
    hideStick()
    heading.alpha = 0
    pointer.valid = false
    startMagnet.x = 0
    startMagnet.y = 0
    startBlob?.style.setProperty('--magnet-x', '0px')
    startBlob?.style.setProperty('--magnet-y', '0px')
    requestAnimationFrame(() => {
      if (naming) nameInput?.focus({ preventScroll: true })
      else startBtn?.focus({ preventScroll: true })
    })
    root.dispatchEvent(new Event('playchange', { bubbles: true }))
  }

  const kill = () => {
    if (!running || !playing || localOwner < 0) return
    pendingKillSeq += 1
    cells = cells.filter((c) => Number(c.owner) !== Number(localOwner))
    if (!isHost) publishInput(performance.now(), true)
    handleLocalDeath()
  }

  const finishEmptyLobby = () => {
    // Wipe abandoned human seats left behind when nobody is live.
    session.writeSlots(defaultSlots())
    slotDiffEnabled = true
    emptyLobby = false
  }

  const bindSession = async () => {
    session = await connectPlaySession({
      onHostChange(next, meta) {
        hostKnown = true
        isHost = next
        if (next) {
          cellSnapBuffer = []
          eatenCells = new Map()
          armHostTimer()
        }
        if (next && meta?.empty) {
          emptyLobby = true
          slotDiffEnabled = false
          remotePlayLife = new Map()
          remoteDead = new Set()
          lastRemoteInput = new Map()
          lastAdoptSig = new Map()
          clearArena()
          lastCellPub = 0
          lastFoodPub = 0
          if (session) finishEmptyLobby()
        } else if (next) {
          slotDiffEnabled = true
          syncArena()
        }
        syncLiveCount()
      },
      onSlots: applySlots,
      onCells: applyRemoteCells,
      onFood: applyRemoteFood,
      onInputs(next) {
        netInputs = next || {}
      },
      onPresence(next) {
        netPresence = next || {}
        syncLiveCount()
        syncArena()
      },
    })
    if (emptyLobby) finishEmptyLobby()
    else slotDiffEnabled = isHost
    syncLiveCount()
    return session
  }

  const start = () => {
    if (running) return
    running = true
    playing = false
    localOwner = -1
    isHost = false
    hostKnown = false
    slotDiffEnabled = false
    emptyLobby = false
    netSlots = defaultSlots()
    netInputs = {}
    netPresence = {}
    hadLocalCells = false
    playLife = 0
    remotePlayLife = new Map()
    remoteDead = new Set()
    lastRemoteInput = new Map()
    lastAdoptSig = new Map()
    cellSnapBuffer = []
    playLockedUntil = 0
    setMapFull(false)
    root.classList.remove('is-playing')
    resize()
    clearArena()
    last = performance.now()
    observer.observe(root)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('blur', onBlur)
    rafId = requestAnimationFrame(tick)
    renderBoard(boardEntries)
    unsubBoard = subscribeTop10(renderBoard, () => renderBoard(boardEntries))
    sessionReady = bindSession()
    requestAnimationFrame(() => startBtn?.focus({ preventScroll: true }))
  }

  const onPageHide = () => {
    session?.disconnect()
  }

  const onBlur = () => setEjectHeld(false)

  const stop = () => {
    if (!running) return
    running = false
    playing = false
    root.classList.remove('is-playing')
    cancelAnimationFrame(rafId)
    if (hostTimer) {
      window.clearInterval(hostTimer)
      hostTimer = 0
    }
    observer.disconnect()
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('blur', onBlur)
    session?.disconnect()
    session = null
    sessionReady = null
    localOwner = -1
    isHost = false
    hostKnown = false
    slotDiffEnabled = false
    netSlots = defaultSlots()
    unsubBoard?.()
    unsubBoard = null
    hideNamePrompt()
    setMapFull(false)
    tap.id = null
    setEjectHeld(false)
    boost = 0
    syncSplit()
    hideStick()
    heading.alpha = 0
    root.dispatchEvent(new Event('playchange', { bubbles: true }))
  }

  boardEl?.addEventListener('scroll', syncBoardChevron, { passive: true })
  // pointerup is more reliable than click when page-swipe touch handlers are active
  startBtn?.addEventListener('pointerup', (e) => {
    if (e.button !== 0) return
    beginPlay()
  })
  nameInput?.addEventListener('input', () => {
    const caret = nameInput.selectionStart
    const next = sanitizeName(nameInput.value)
    if (nameInput.value !== next) {
      nameInput.value = next
      const pos = Math.min(caret ?? next.length, next.length)
      nameInput.setSelectionRange(pos, pos)
    }
  })
  nameForm?.addEventListener('submit', async (e) => {
    e.preventDefault()
    const name = sanitizeName(nameInput?.value)
    if (!NAME_PATTERN.test(name) || !pendingNameScore) return
    const score = pendingNameScore
    try {
      await submitScore(name, score)
      hideNamePrompt()
      requestAnimationFrame(() => startBtn?.focus({ preventScroll: true }))
    } catch {
      nameInput?.focus({ preventScroll: true })
    }
  })
  nameSkip?.addEventListener('click', () => {
    hideNamePrompt()
    requestAnimationFrame(() => startBtn?.focus({ preventScroll: true }))
  })
  shootBtn?.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    tryLaunch()
  })
  ejectBtn?.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ejectBtn.setPointerCapture?.(e.pointerId)
    if (running && playing) setEjectHeld(true)
  })
  const releaseEject = () => setEjectHeld(false)
  ejectBtn?.addEventListener('pointerup', releaseEject)
  ejectBtn?.addEventListener('pointercancel', releaseEject)
  ejectBtn?.addEventListener('lostpointercapture', releaseEject)
  ejectBtn?.addEventListener('contextmenu', (e) => e.preventDefault())

  return {
    start,
    stop,
    kill,
    get muted() {
      return sfx.muted
    },
    setMuted(next) {
      sfx.setMuted(next)
    },
  }
}
