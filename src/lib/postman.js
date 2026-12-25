// The postman: a hand-drawn canvas rig with a small state machine, driven by real upload progress.
// Every pose is a flat object of numbers, so moving between any two poses is one line of blending (see `settle`).

const TAU = Math.PI * 2
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const lerp = (a, b, t) => a + (b - a) * t
const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t) }
const ramp = (v, from, to) => smooth((v - from) / (to - from))
const noise = (seed) => { const x = Math.sin(seed * 127.1 + 3.7) * 43758.5453; return x - Math.floor(x) }
const calm = matchMedia('(prefers-reduced-motion: reduce)')

const COBALT = '#2447e8', COBALT_DARK = '#1a34b4', INK = '#14193a', CORAL = '#ff4b33', CORAL_DARK = '#d5321f'
const SKIN = '#f6b48d', SKIN_DARK = '#e2906a', CREAM = '#fff6e6', CREAM_DARK = '#e6d3bd', SUN = '#ffd23f'

// The world is drawn in the greys of the page around it, so that he is the only colour. One set for each theme:
// a street, a mountain, and home in the evening.
const WORLDS = {
  light: [
    { sky: '#fcfcfd', low: '#f6f6f8', disc: '#ffffff', far: '#f3f3f5', mid: '#ececf0', ground: '#dedee4', edge: '#efeff2', near: '#d3d3da', house: ['#e4e4e9', '#dedee4', '#e9e9ed'], window: '#f8f8fa', cloud: '#ffffff', dust: '#ffffff', wind: '#b4b4bf' },
    { sky: '#f7f9fc', low: '#e9eff6', disc: '#ffffff', far: '#dce4ee', mid: '#c9d5e3', ground: '#ffffff', edge: '#f1f5fa', near: '#d5dfea', house: ['#a3b4c7', '#94a7bc', '#b1c0d0'], window: '#ffffff', cloud: '#ffffff', dust: '#ffffff', wind: '#a5b5c8' },
    { sky: '#e4e4ea', low: '#f3f3f6', disc: '#ffffff', far: '#d6d6de', mid: '#c8c8d2', ground: '#b9b9c5', edge: '#cfcfd8', near: '#aaaab7', house: ['#bdbdc8', '#b3b3bf', '#c5c5cf'], window: '#ffe08a', cloud: '#f1f1f5', dust: '#ececf1', wind: '#ffffff' },
  ],
  dark: [
    { sky: '#111113', low: '#1a1a1d', disc: '#222226', far: '#1f1f23', mid: '#27272c', ground: '#34343b', edge: '#45454e', near: '#1c1c20', house: ['#2c2c32', '#313138', '#27272c'], window: '#4a4a54', cloud: '#212125', dust: '#5b5b66', wind: '#5b5b66' },
    { sky: '#10141a', low: '#1a212a', disc: '#26303c', far: '#202a35', mid: '#2c3947', ground: '#4c5b6c', edge: '#66778a', near: '#1f2832', house: ['#33424f', '#3b4b5a', '#2b3844'], window: '#66778a', cloud: '#222c37', dust: '#8a9bae', wind: '#6d7f93' },
    { sky: '#0b0b0e', low: '#1b1b22', disc: '#d8d8de', far: '#1a1a20', mid: '#212129', ground: '#2b2b35', edge: '#3c3c48', near: '#15151a', house: ['#25252e', '#2a2a34', '#20202a'], window: '#ffd96b', cloud: '#1e1e25', dust: '#4a4a57', wind: '#4a4a57' },
  ],
}

const channels = new Map()
const rgb = (hex) => {
  if (!channels.has(hex)) channels.set(hex, [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))
  return channels.get(hex)
}
const mix = (a, b, t) => {
  if (t <= 0) return a
  if (t >= 1) return b
  const [p, q] = [rgb(a), rgb(b)]
  return `#${p.map((v, i) => Math.round(lerp(v, q[i], t)).toString(16).padStart(2, '0')).join('')}`
}
const blend = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, Array.isArray(a[k]) ? a[k].map((c, i) => mix(c, b[k][i], t)) : mix(a[k], b[k], t)]))

// ---------------------------------------------------------------- poses
// Hands are measured from the shoulder; feet from the ground under him. Up is negative.
const STAND = {
  hipX: 0, hipY: -60, lean: 0, squash: 1, head: 0, lookX: 0.5, lookY: 0,
  handFx: 24, handFy: 46, handBx: -26, handBy: 44, footFx: 17, footFy: 0, footFr: 0, footBx: -15, footBy: 0, footBr: 0,
  bag: 0, smile: 0.4, eyes: 1, brow: 0, drag: 0, book: 0,
}
const pose = (changes) => ({ ...STAND, ...changes })

const poses = {
  idle(t, look) {
    const breath = Math.sin(t * 2.1)
    const wave = ramp(t % 6, 3.2, 3.6) * (1 - ramp(t % 6, 4.9, 5.3))
    return pose({
      hipX: Math.sin(t * 0.9) * 3, hipY: -60 + breath * 1.6, squash: 1 + breath * 0.018, lean: Math.sin(t * 0.9) * 0.03,
      head: look.x * 0.08 + wave * 0.1, lookX: look.x, lookY: look.y, brow: wave * 4,
      handFx: lerp(24, 46 + Math.sin(t * 13) * 13, wave), handFy: lerp(46, -44, wave), smile: 0.4 + wave * 0.6,
    })
  },
  notice(t, look) {
    const hop = Math.abs(Math.sin(t * 6.5))
    return pose({
      hipY: -52 - hop * 7, squash: 0.95 + hop * 0.07, lean: 0.1, head: -0.12 + look.x * 0.1, lookX: look.x, lookY: look.y,
      handFx: 26, handFy: 30, handBx: -4, handBy: 34, footFx: 26, footBx: -24, bag: 1, smile: 1, eyes: 1.25, brow: 6,
    })
  },
  skate(t) {
    const push = t % 2.1 / 0.8 // the first 0.8s of every 2.1s is a push
    const kick = push < 1 ? Math.sin(push * Math.PI) : 0
    const sway = Math.sin(t * 3.1)
    return pose({
      hipX: -2 + kick * 8, hipY: -47 + Math.sin(t * 9) * 1.2 + kick * 5, lean: 0.2 + kick * 0.16, squash: 0.97, head: -0.16, lookX: 1,
      handFx: 44 - kick * 26, handFy: 6 + sway * 7 + kick * 22, handBx: -46 + kick * 12, handBy: 8 - sway * 8,
      footFx: 27, footBx: push < 1 ? lerp(18, -78, smooth(push)) * kick + -30 * (1 - kick) : -30, footBy: kick * 19, footBr: kick * 0.5,
      smile: 0.8, drag: 1,
    })
  },
  ski(t) {
    const carve = Math.sin(t * 2.6)
    return pose({
      hipX: -10, hipY: -39 + carve * 4, lean: 0.62 + carve * 0.05, squash: 0.95, head: -0.5, lookX: 1,
      handFx: 40, handFy: 20 + carve * 3, handBx: 26, handBy: 30 - carve * 3, footFx: 14, footBx: -8, smile: 0.9, drag: 1,
    })
  },
  ollie: () => pose({ hipY: -44, lean: 0.08, head: -0.1, handFx: 46, handFy: -26, handBx: -48, handBy: -22, footFx: 25, footFy: -10, footFr: -0.25, footBx: -26, footBy: -2, smile: 1, eyes: 1.2, brow: 6, drag: 1 }),
  kickflip: () => pose({ hipY: -66, lean: 0.12, head: 0.15, lookY: 0.8, handFx: 50, handFy: -8, handBx: -50, handBy: -14, footFx: 27, footFy: -42, footFr: -0.2, footBx: -24, footBy: -40, footBr: 0.2, smile: 1, brow: 6, drag: 1 }),
  flip: () => pose({ hipY: -42, lean: 0.45, head: 0.3, handFx: 34, handFy: 40, handBx: 18, handBy: 46, footFx: 24, footFy: -6, footBx: -22, footBy: -6, smile: 1, eyes: 1.1, drag: 1 }),
  daffy: () => pose({ hipY: -56, lean: 0.05, head: -0.1, handFx: 44, handFy: -34, handBx: -46, handBy: -20, footFx: 50, footFy: -34, footFr: -0.75, footBx: -48, footBy: -16, footBr: 0.75, smile: 1, eyes: 1.2, brow: 7, drag: 1 }),
  tumble: (t) => pose({ hipY: -58, lean: 0.2, head: Math.sin(t * 19) * 0.25, handFx: 44 * Math.cos(t * 15), handFy: 44 * Math.sin(t * 15), handBx: -44 * Math.cos(t * 13), handBy: 40 * Math.sin(t * 17), footFx: 34, footFy: -20 + 14 * Math.sin(t * 16), footFr: -0.6, footBx: -30, footBy: -16 + 14 * Math.cos(t * 14), footBr: 0.7, bag: 1, smile: -1, eyes: 1.5, brow: 9 }),
  sit: (t) => pose({ hipY: -17, lean: -0.16 + Math.sin(t * 2.2) * 0.05, squash: 0.94, head: Math.sin(t * 2.2) * 0.14, handFx: 26, handFy: 44, handBx: -34, handBy: 52, footFx: 58, footFy: -5, footFr: -0.9, footBx: 46, footBy: -3, footBr: -0.6, bag: 0.5, smile: -0.7, eyes: -1, brow: 3 }),
  deliver(t) {
    const hop = Math.abs(Math.sin(t * 5))
    return pose({ hipY: -60 - hop * 5, squash: 1 + hop * 0.05, head: -0.18, lookX: 0.3, lookY: -0.9, handFx: 23, handFy: -76, handBx: -17, handBy: -76, footFx: 20, footBx: -19, smile: 1, eyes: 1.15, brow: 7, book: 1 })
  },
}

const settle = (now, goal, amount) => { for (const k in goal) now[k] += (goal[k] - now[k]) * amount }

// ---------------------------------------------------------------- drawing him
function blob(ctx, x, y, rx, ry, color, turn = 0) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, turn, 0, TAU)
  ctx.fill()
}

function box(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
}

/** A noodle limb of fixed length: the closer its ends, the more it bows. */
function limb(ctx, x1, y1, x2, y2, length, bend, width, color) {
  const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1
  const bow = Math.sqrt(Math.max(0, length * length - d * d)) * 0.8 * bend
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.quadraticCurveTo((x1 + x2) / 2 - (dy / d) * bow, (y1 + y2) / 2 + (dx / d) * bow, x2, y2)
  ctx.stroke()
}

function shoe(ctx, x, y, turn, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(-10, 0); ctx.lineTo(-10, -13); ctx.quadraticCurveTo(2, -17, 6, -12); ctx.quadraticCurveTo(22, -11, 21, 0)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawBoard(ctx, x, y, turn, flip = 0) {
  const thin = Math.cos(flip)
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.scale(1, Math.abs(thin) < 0.15 ? 0.15 : thin)
  for (const wheel of [-36, 36]) { blob(ctx, wheel, 11, 8, 8, CREAM); blob(ctx, wheel, 11, 3, 3, INK) }
  ctx.strokeStyle = thin < 0 ? SUN : CORAL
  ctx.lineWidth = 8
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(-64, -9); ctx.quadraticCurveTo(-54, 0, -44, 0); ctx.lineTo(44, 0); ctx.quadraticCurveTo(54, 0, 64, -9)
  ctx.stroke()
  ctx.restore()
}

function drawSki(ctx, x, y, turn, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.strokeStyle = color
  ctx.lineWidth = 6
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(-66, 0); ctx.lineTo(62, 0); ctx.quadraticCurveTo(78, 0, 86, -14)
  ctx.stroke()
  ctx.restore()
}

function drawBook(ctx, x, y, scale, t) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.rotate(Math.sin(t * 5) * 0.05)
  ctx.fillStyle = CORAL
  ctx.beginPath(); ctx.roundRect(-40, -46, 80, 50, 5); ctx.fill()
  for (const side of [-1, 1]) {
    ctx.fillStyle = side < 0 ? CREAM : '#ffffff'
    ctx.beginPath()
    ctx.moveTo(0, -42); ctx.quadraticCurveTo(side * 18, -54, side * 36, -46); ctx.lineTo(side * 36, -4); ctx.quadraticCurveTo(side * 18, -12, 0, 0)
    ctx.fill()
    ctx.strokeStyle = CREAM_DARK
    ctx.lineWidth = 2.5
    for (const row of [0, 9, 18]) {
      ctx.beginPath(); ctx.moveTo(side * 8, -36 + row); ctx.quadraticCurveTo(side * 18, -42 + row, side * 29, -38 + row); ctx.stroke()
    }
  }
  ctx.restore()
}

function drawHead(ctx, p, t) {
  const back = p.drag * 3
  blob(ctx, -20, -34, 16, 17, CREAM) // hair
  blob(ctx, 5, -36, 35, 33, SKIN)
  ctx.save()
  ctx.beginPath(); ctx.ellipse(5, -36, 35, 33, 0, 0, TAU); ctx.clip()
  blob(ctx, -20, -14, 32, 34, SKIN_DARK)
  blob(ctx, 12, -40, 36, 32, SKIN)
  ctx.restore()
  blob(ctx, -14, -32, 8, 10, SKIN); blob(ctx, -13, -32, 4, 6, SKIN_DARK) // ear

  const lx = p.lookX * 3.5, ly = p.lookY * 3.5
  if (p.eyes < 0) { // dizzy
    ctx.strokeStyle = INK
    ctx.lineWidth = 2.6
    for (const x of [14, 34]) {
      ctx.beginPath()
      for (let a = 0; a < 11; a += 0.4) ctx.lineTo(x + Math.cos(a + t * 5) * a * 0.75, -42 + Math.sin(a + t * 5) * a * 0.75)
      ctx.stroke()
    }
  } else {
    const blink = (t % 3.7) < 0.12 ? 0.1 : 1
    for (const x of [14, 33]) {
      blob(ctx, x + lx, -42 + ly, 4.4, 6.8 * p.eyes * blink, INK)
      if (blink === 1) blob(ctx, x + lx + 1.6, -44.5 + ly, 1.5, 1.8, '#ffffff')
    }
  }
  ctx.strokeStyle = CREAM
  ctx.lineWidth = 5
  ctx.lineCap = 'round'
  for (const [x, tilt] of [[13, 1], [34, -1]]) {
    ctx.beginPath(); ctx.moveTo(x - 6, -54 - p.brow + tilt); ctx.quadraticCurveTo(x, -58 - p.brow, x + 6, -54 - p.brow - tilt); ctx.stroke()
  }
  if (p.smile > 0.65) blob(ctx, 24, -11, 9, 8 * p.smile, '#8c2230') // open grin under the moustache
  if (p.smile < -0.4) blob(ctx, 25, -10, 6, 7, '#8c2230')
  // moustache, with ends that lift in the wind
  const flick = Math.sin(t * 17) * 1.6 * p.drag
  ctx.fillStyle = CREAM
  ctx.beginPath()
  ctx.moveTo(26, -28)
  ctx.bezierCurveTo(12, -32, -2 - back, -20, -8 - back * 2, -21 - flick - back)
  ctx.bezierCurveTo(-4, -6, 18, -6, 26, -16)
  ctx.bezierCurveTo(32, -7, 48, -8, 52 - back, -21 - flick * 0.6)
  ctx.bezierCurveTo(46, -22, 38, -32, 26, -28)
  ctx.fill()
  blob(ctx, 29, -31, 12, 10, '#f0845f'); blob(ctx, 32, -34, 4, 3, '#ffb394')

  // cap
  ctx.fillStyle = COBALT
  ctx.beginPath()
  ctx.moveTo(-31, -52)
  ctx.bezierCurveTo(-52, -84, -24, -98, 8, -96)
  ctx.bezierCurveTo(44, -95, 52, -76, 38, -58)
  ctx.quadraticCurveTo(4, -70, -31, -52)
  ctx.fill()
  ctx.fillStyle = COBALT_DARK
  ctx.beginPath()
  ctx.moveTo(-31, -52); ctx.bezierCurveTo(-46, -76, -36, -90, -18, -93); ctx.bezierCurveTo(-30, -78, -22, -66, -16, -60)
  ctx.fill()
  ctx.strokeStyle = INK
  ctx.lineWidth = 9
  ctx.lineCap = 'butt'
  ctx.beginPath(); ctx.moveTo(-32, -50); ctx.quadraticCurveTo(4, -68, 40, -57); ctx.stroke()
  ctx.fillStyle = INK
  ctx.beginPath(); ctx.moveTo(8, -61); ctx.quadraticCurveTo(44, -66, 63, -49); ctx.quadraticCurveTo(44, -51, 10, -53); ctx.fill()
  blob(ctx, 19, -77, 10.5, 10.5, SUN)
  box(ctx, 13, -81.5, 12, 9, 1.5, '#ffffff')
  ctx.strokeStyle = COBALT
  ctx.lineWidth = 1.6
  ctx.beginPath(); ctx.moveTo(13.5, -81); ctx.lineTo(19, -76.5); ctx.lineTo(24.5, -81); ctx.stroke()
}

/** Draws him with the origin on the ground (or deck) under his feet. */
function drawPostman(ctx, p, t, { gear = '', flip = 0, tilt = 0, cargo = false, swing = 0 } = {}) {
  const deck = gear === 'board' ? 19 : gear === 'skis' ? 4 : 0
  ctx.save()
  if (gear === 'board') drawBoard(ctx, 0, -14, tilt, flip)
  ctx.translate(0, -deck)

  const c = Math.cos(p.lean), s = Math.sin(p.lean)
  const at = (x, y) => [p.hipX + (x * c - y * s), p.hipY + (x * s + y * c) * p.squash]
  const [sx, sy] = at(-2, -50)
  const handB = [sx + p.handBx, sy + p.handBy], handF = [sx + p.handFx + 4, sy + p.handFy]

  if (gear === 'skis') {
    drawSki(ctx, p.footBx, p.footBy + 2, p.footBr, CORAL_DARK)
    pole(ctx, handB, p)
  }
  limb(ctx, sx - 10, sy, ...handB, 62, 1, 14, COBALT_DARK)
  blob(ctx, ...handB, 9.5, 9.5, CREAM_DARK)

  limb(ctx, ...at(-10, 0), p.footBx, p.footBy - 10, 62, -1, 17, '#13246f')
  shoe(ctx, p.footBx, p.footBy, p.footBr, '#5c2018')
  if (gear === 'skis') drawSki(ctx, p.footFx, p.footFy + 3, p.footFr, CORAL)
  limb(ctx, ...at(11, 0), p.footFx, p.footFy - 10, 62, -1, 17, '#1b2f8f')
  shoe(ctx, p.footFx, p.footFy, p.footFr, '#7a2c20')

  // scarf tails: hang when still, stream out behind when moving
  const [nx, ny] = at(-10, -62)
  for (const [i, color] of [[1, CORAL_DARK], [0, CORAL]]) {
    ctx.strokeStyle = color
    ctx.lineWidth = 12
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(nx, ny)
    for (let k = 1; k <= 6; k++) {
      const wave = Math.sin(t * 13 - k * 1.1 + i) * k * 1.9 * p.drag
      ctx.lineTo(nx - k * lerp(1.5, 12 - i * 2, p.drag), ny + k * lerp(7, 0.5, p.drag) + wave + i * 5)
    }
    ctx.stroke()
  }

  ctx.save()
  ctx.translate(p.hipX, p.hipY)
  ctx.rotate(p.lean)
  ctx.scale(1 / Math.sqrt(p.squash), p.squash)
  const coat = new Path2D('M-22-60C-34-40-41-12-37 9Q0 22 37 9C41-12 33-40 20-60Q0-70-22-60Z')
  ctx.fillStyle = COBALT
  ctx.fill(coat)
  ctx.save()
  ctx.clip(coat)
  blob(ctx, -36, -18, 27, 60, COBALT_DARK, 0.12)
  ctx.restore()
  for (const y of [-40, -23]) blob(ctx, 21, y, 3.6, 3.6, SUN)
  ctx.strokeStyle = CREAM_DARK // bag strap
  ctx.lineWidth = 7
  ctx.beginPath(); ctx.moveTo(16, -61); ctx.quadraticCurveTo(-8, -36, -25, -4); ctx.stroke()

  // the bag
  ctx.save()
  ctx.translate(-12, -10)
  ctx.rotate(swing)
  if (p.bag > 0.05) { ctx.fillStyle = '#8a5a3c'; ctx.beginPath(); ctx.ellipse(0, 1, 28, 9 * p.bag, 0, 0, TAU); ctx.fill() }
  if (cargo) {
    ctx.save(); ctx.rotate(0.16); box(ctx, -17, -17, 30, 32, 2, '#ffffff'); box(ctx, -12, -11, 19, 3, 1, '#c9d3ff'); box(ctx, -12, -5, 14, 3, 1, '#c9d3ff'); ctx.restore()
  }
  box(ctx, -31, 0, 62, 41, 10, CREAM)
  ctx.save(); ctx.beginPath(); ctx.roundRect(-31, 0, 62, 41, 10); ctx.clip(); box(ctx, -36, 27, 80, 20, 0, CREAM_DARK); ctx.restore()
  ctx.save()
  ctx.scale(1, lerp(1, -0.75, clamp(p.bag))) // the flap swings up past flat
  ctx.fillStyle = p.bag > 0.55 ? CREAM_DARK : '#ffffff'
  ctx.beginPath(); ctx.roundRect(-32, -2, 64, 23, [8, 8, 14, 14]); ctx.fill()
  blob(ctx, 0, 14, 4, 4, COBALT)
  ctx.restore()
  ctx.restore()

  blob(ctx, 0, -61, 25, 10, CORAL, -0.06) // scarf wrap
  blob(ctx, -9, -58, 15, 7, CORAL_DARK, 0.1)
  blob(ctx, 5, -63, 20, 7, CORAL, -0.06)
  ctx.restore()

  const [hx, hy] = at(1, -61)
  ctx.save()
  ctx.translate(hx, hy)
  ctx.rotate(p.lean * 0.45 + p.head)
  drawHead(ctx, p, t)
  ctx.restore()

  if (p.book > 0.05) drawBook(ctx, (handF[0] + handB[0]) / 2, Math.min(handF[1], handB[1]) + 2, p.book * 1.5, t)
  if (gear === 'skis') pole(ctx, handF, p)
  limb(ctx, sx + 9, sy + 2, ...handF, 62, 1, 14, '#3357f5')
  blob(ctx, ...handF, 10, 10, '#ffffff')
  ctx.restore()
}

function pole(ctx, [x, y], p) {
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  ctx.beginPath(); ctx.moveTo(x + 6, y - 6); ctx.lineTo(x - 62 * p.lean - 34, y + 30 + 14 * (1 - p.lean)); ctx.stroke()
}

// ---------------------------------------------------------------- drawing his world
const scenery = {
  house(ctx, c, seed) {
    const w = 110 + noise(seed) * 80, h = 130 + noise(seed + 1) * 170, color = c.house[Math.floor(noise(seed + 2) * 3)]
    box(ctx, -w / 2, -h, w, h + 60, 4, color)
    ctx.fillStyle = mix(color, INK, 0.13)
    ctx.beginPath()
    if (noise(seed + 3) > 0.4) { ctx.moveTo(-w / 2 - 12, -h + 4); ctx.lineTo(0, -h - 62); ctx.lineTo(w / 2 + 12, -h + 4) } else ctx.roundRect(-w / 2 - 8, -h - 14, w + 16, 22, 6)
    ctx.fill()
    for (let y = -h + 32, row = 0; y < -40; y += 48, row++) {
      for (const [i, x] of [-w / 4 - 9, w / 4 - 9].entries()) box(ctx, x, y, 18, 25, 9, noise(seed + row * 2 + i) > 0.35 ? c.window : mix(color, INK, 0.22))
    }
  },
  pine(ctx, c, seed) {
    const h = 130 + noise(seed) * 130, color = c.house[Math.floor(noise(seed + 2) * 3)]
    for (let i = 2; i >= 0; i--) {
      const top = -h + i * h * 0.24, w = h * (0.2 + i * 0.1)
      ctx.fillStyle = color
      ctx.beginPath(); ctx.moveTo(0, top); ctx.quadraticCurveTo(w * 0.45, top + h * 0.3, w, top + h * 0.46); ctx.quadraticCurveTo(0, top + h * 0.56, -w, top + h * 0.46); ctx.quadraticCurveTo(-w * 0.45, top + h * 0.3, 0, top); ctx.fill()
      ctx.fillStyle = c.edge
      ctx.beginPath(); ctx.moveTo(0, top); ctx.quadraticCurveTo(w * 0.2, top + h * 0.14, w * 0.42, top + h * 0.22); ctx.quadraticCurveTo(0, top + h * 0.17, -w * 0.36, top + h * 0.2); ctx.quadraticCurveTo(-w * 0.16, top + h * 0.12, 0, top); ctx.fill()
    }
  },
  lamp(ctx, c, seed, night) {
    box(ctx, -4, -230, 8, 232, 4, c.near)
    box(ctx, -4, -234, 46, 8, 4, c.near)
    blob(ctx, 40, -222, 13, 10, c.window)
    if (night > 0.3) { ctx.globalAlpha = night * 0.16; ctx.fillStyle = c.window; ctx.beginPath(); ctx.moveTo(32, -218); ctx.lineTo(48, -218); ctx.lineTo(110, 4); ctx.lineTo(-30, 4); ctx.fill(); ctx.globalAlpha = 1 }
  },
  letterbox(ctx) {
    box(ctx, -40, -14, 80, 18, 5, INK)
    box(ctx, -33, -138, 66, 130, 6, CORAL); box(ctx, -33, -138, 20, 130, 6, CORAL_DARK)
    ctx.fillStyle = CORAL
    ctx.beginPath(); ctx.ellipse(0, -138, 41, 24, 0, Math.PI, TAU); ctx.fill()
    box(ctx, -42, -142, 84, 11, 5, CORAL_DARK)
    box(ctx, -18, -116, 42, 9, 4, INK); box(ctx, -14, -94, 34, 30, 3, CREAM)
    for (const y of [-86, -79, -72]) box(ctx, -8, y, 22, 2.5, 1, COBALT)
  },
  hydrant(ctx) {
    box(ctx, -17, -8, 34, 10, 3, COBALT_DARK); box(ctx, -12, -42, 24, 38, 4, COBALT); box(ctx, -20, -32, 40, 11, 5, COBALT_DARK)
    ctx.fillStyle = COBALT; ctx.beginPath(); ctx.arc(0, -42, 14, Math.PI, TAU); ctx.fill(); box(ctx, -4, -62, 8, 9, 3, COBALT_DARK)
  },
  parcels(ctx) {
    box(ctx, -30, -32, 60, 34, 3, '#c98a55'); box(ctx, -5, -32, 10, 34, 0, CREAM); box(ctx, -20, -58, 38, 28, 3, '#e0a36c'); box(ctx, -5, -58, 8, 28, 0, CORAL)
  },
  rock(ctx, c) {
    ctx.fillStyle = c.house[1]; ctx.beginPath(); ctx.moveTo(-38, 4); ctx.quadraticCurveTo(-34, -34, -6, -40); ctx.quadraticCurveTo(26, -38, 38, 4); ctx.fill()
    ctx.fillStyle = c.edge; ctx.beginPath(); ctx.moveTo(-28, -22); ctx.quadraticCurveTo(-18, -46, 4, -42); ctx.quadraticCurveTo(24, -36, 29, -20); ctx.quadraticCurveTo(12, -26, 2, -18); ctx.quadraticCurveTo(-12, -28, -28, -22); ctx.fill()
  },
  snowman(ctx) {
    blob(ctx, 0, -16, 25, 21, '#ffffff'); blob(ctx, -7, -12, 17, 16, '#e3eaf2'); blob(ctx, 2, -18, 21, 18, '#ffffff'); blob(ctx, 0, -46, 16, 15, '#ffffff')
    box(ctx, -15, -36, 30, 7, 3, CORAL); blob(ctx, -5, -49, 2.2, 2.6, INK); blob(ctx, -13, -48, 2.2, 2.6, INK)
    ctx.fillStyle = '#ff9d2e'; ctx.beginPath(); ctx.moveTo(-9, -46); ctx.lineTo(-27, -42); ctx.lineTo(-8, -41); ctx.fill()
  },
  home(ctx, c, seed, night, t) {
    const glow = ctx.createRadialGradient(40, -120, 60, 40, -120, 330)
    glow.addColorStop(0, 'rgba(255,210,63,.38)'); glow.addColorStop(1, 'rgba(255,210,63,0)')
    ctx.fillStyle = glow; ctx.fillRect(-300, -460, 680, 463)
    box(ctx, -110, -190, 290, 200, 6, '#fff0d6'); box(ctx, -110, -190, 60, 200, 6, '#ecd2b4')
    ctx.fillStyle = CORAL; ctx.beginPath(); ctx.moveTo(-146, -180); ctx.lineTo(-84, -300); ctx.lineTo(152, -300); ctx.lineTo(216, -180); ctx.closePath(); ctx.fill()
    ctx.fillStyle = CORAL_DARK; ctx.beginPath(); ctx.moveTo(-146, -180); ctx.lineTo(-84, -300); ctx.lineTo(-52, -300); ctx.lineTo(-92, -180); ctx.fill()
    box(ctx, 96, -350, 36, 74, 4, '#ecd2b4')
    for (let i = 0; i < 3; i++) { const k = (t * 0.35 + i / 3) % 1; ctx.globalAlpha = 0.5 * (1 - k); blob(ctx, 114 + Math.sin(k * 5 + i) * 12, -360 - k * 90, 9 + k * 16, 9 + k * 14, c.cloud) } ctx.globalAlpha = 1
    box(ctx, -78, -122, 68, 124, [34, 34, 0, 0], COBALT); blob(ctx, -22, -58, 4, 4, SUN)
    box(ctx, 32, -144, 112, 84, 8, SUN); box(ctx, 84, -144, 7, 84, 0, '#fff0d6'); box(ctx, 32, -106, 112, 7, 0, '#fff0d6'); box(ctx, 24, -62, 128, 11, 4, '#ecd2b4')
  },
}

const POST_X = { idle: 0.76, ride: 0.42 }
const NARROW = 640 // the words stand above him instead of beside him
const TRICKS = { town: ['ollie', 'kickflip', 'flip'], snow: ['daffy', 'flip', 'ollie'] }
const FULL_SPEED = 640

export function createScene(canvas) {
  const ctx = canvas.getContext('2d')
  let state, since, time = 0, camera, speed, shown, target, zoom, place, body, jump, gear, cargo, swing, camLift
  let look = { x: 0.4, y: 0 }, cursor = null, paper, shift, spin, trickCount, pending, blockers, props, bits, winds, layers
  let width = 0, height = 0, W = 0, H = 0, k = 1, previous = 0, frame = 0

  function reset() {
    state = 'idle'; since = 0; camera = 0; speed = 0; shown = 0; target = 0; zoom = 1.28; place = POST_X.idle
    body = { ...STAND }; jump = null; gear = ''; cargo = false; swing = 0; camLift = 0; paper = null; shift = 0; spin = 0; trickCount = 0
    pending = {}; blockers = []; bits = []; winds = []
    props = [{ kind: 'letterbox', x: null }]
    layers = { clouds: { par: 0.05, gap: 420, next: 0, items: [] }, back: { par: 0.42, gap: 165, next: null, items: [] }, lamps: { par: 1, gap: 760, next: 1500, items: [] } }
    resize()
    place = width < NARROW ? 0.5 : POST_X.idle
    for (let i = 0; i < 40; i++) update(1 / 30) // fills the street before anyone sees it, also with reduced motion
  }

  const enter = (next) => { state = next; since = 0 }
  const snowy = () => ramp(shown, 0.4, 0.5) * (1 - ramp(shown, 0.8, 0.9))
  const nightly = () => ramp(shown, 0.8, 0.92)
  const cx = () => place * W + shift
  const hills = (x) => snowy() * (Math.sin(x / 420) * 40 + Math.sin(x / 187) * 13) + Math.sin(x / 700) * 5
  const groundY = (sx) => H - 118 + hills(camera + sx) - camLift + snowy() * 0.13 * (sx - place * W)

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2)
    width = canvas.clientWidth; height = canvas.clientHeight
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr)
    }
    k = clamp(Math.min(height / 560, width / 560), 0.5, 1.4) * zoom
    W = width / k; H = height / k
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0)
  }

  const bit = (kind, x, y, vx, vy, life, size, color, pull = 0) => bits.push({ kind, x, y, vx, vy, age: 0, life, size, color, pull, turn: Math.random() * TAU, roll: (Math.random() - 0.5) * 12 })
  function burst(x, y, color, count = 7) { // the little strokes around a landing or a bump
    for (let i = 0; i < count; i++) {
      const a = Math.PI + (i + 0.5) / count * Math.PI
      bit('dash', x + Math.cos(a) * 26, y + Math.sin(a) * 14, Math.cos(a) * 330, Math.sin(a) * 250, 0.32, 6, color)
    }
  }

  function startJump(kind, tall = kind === 'flip' ? 215 : 135, time = kind === 'flip' ? 1 : 0.8) {
    jump = { kind, t: 0, time, tall }
    burst(cx(), groundY(cx()), colors().wind, 5)
  }

  const colors = () => {
    const [street, mountain, evening] = WORLDS[document.documentElement.classList.contains('dark') ? 'dark' : 'light']
    return nightly() > 0 ? blend(mountain, evening, nightly()) : blend(street, mountain, ramp(shown, 0.4, 0.5))
  }

  function update(dt) {
    since += dt; time += dt
    // He never outruns the real work: `target` is set by the app and the journey only catches up to it.
    if (state === 'ride') shown = Math.min(target, shown + dt * 0.42)
    const riding = state === 'ride'
    if (state !== 'arrive' && state !== 'crash') speed += ((riding ? FULL_SPEED : 0) - speed) * (1 - Math.exp(-dt * 2.4))
    camera += speed * dt
    const ease = 1 - Math.exp(-dt * 2.2)
    const away = state === 'idle' || state === 'notice' || state === 'catch'
    zoom += ((away ? 1.28 : state === 'deliver' ? 1.2 : 1) - zoom) * ease
    place += ((away ? (width < NARROW ? 0.5 : POST_X.idle) : POST_X.ride) - place) * ease
    camLift += (hills(camera + cx()) * 0.8 - camLift) * (1 - Math.exp(-dt * 5))
    if (props[0]?.kind === 'letterbox' && props[0].x === null) props[0].x = camera + cx() + (width < NARROW ? 105 : 170)

    // where he is looking
    if (cursor && away) {
      const dx = cursor.x / k - cx(), dy = cursor.y / k - (groundY(cx()) - 165)
      const far = Math.hypot(dx, dy) || 1
      look = { x: dx / Math.max(far, 90), y: dy / Math.max(far, 90) }
    }

    let goal
    if (state === 'idle') goal = poses.idle(since, look)
    else if (state === 'notice') goal = poses.notice(since, look)
    else if (state === 'catch') {
      goal = poses.notice(0, { x: -0.3, y: 0.7 })
      paper.t = clamp(since / 0.55)
      if (paper.t >= 1 && !cargo) { cargo = true; body.squash = 0.72; body.hipY += 14; burst(cx() - 10, groundY(cx()) - 60, colors().wind) }
      if (since > 0.62) goal = pose({ smile: 1, eyes: 1.1, brow: 6, hipY: -50 })
      if (since > 0.65 && !jump) { startJump('ollie', 70, 0.4) }
      if (since > 0.8) { gear = 'board'; enter('ride') }
    } else if (state === 'ride') {
      const snow = snowy()
      goal = snow > 0.5 ? poses.ski(since) : poses.skate(since)
      const wanted = snow > 0.5 ? 'skis' : 'board'
      if (gear !== wanted && !jump) startJump(wanted === 'skis' ? 'daffy' : 'ollie', 170, 0.9) // changes kit in mid-air
      if (gear !== wanted && jump && jump.t > 0.45) {
        if (gear === 'board') bit('board', cx(), groundY(cx()) - 90, -240, -160, 1.6, 1, CORAL, 900)
        gear = wanted
      }
      // something to jump over, spawned beyond the right edge
      if (!blockers.length && since > 0.5 && !pending.crash && shown < 0.93) {
        const kinds = snow > 0.5 ? ['rock', 'snowman'] : ['hydrant', 'parcels']
        blockers.push({ kind: kinds[trickCount % 2], x: camera + W + 80, trick: TRICKS[snow > 0.5 ? 'snow' : 'town'][trickCount % 3] })
        trickCount++
      }
      const near = blockers.find((b) => !b.done && b.x - camera - cx() < speed * (b.trick === 'flip' ? 0.5 : 0.4))
      if (near && !jump) { near.done = true; startJump(near.trick) }
      if (pending.crash && since > 1 && !jump) {
        enter('crash')
        blockers = [{ kind: snow > 0.5 ? 'rock' : 'parcels', x: camera + cx() + 74, done: true }]
        burst(cx() + 60, groundY(cx() + 60), '#ffffff', 9)
        if (gear === 'board') bit('board', cx() + 20, groundY(cx()) - 30, 260, -420, 2, 1, CORAL, 1100)
        for (let i = 0; i < 9; i++) bit('paper', cx(), groundY(cx()) - 90, 60 + Math.random() * 420, -300 - Math.random() * 380, 60, 1, i % 3 ? '#ffffff' : '#e8ecff', 330)
        gear = ''; cargo = false
        pending.speed = speed
      }
      if (pending.arrive && shown >= 0.985 && !jump) {
        const distance = Math.max(speed * 0.6, W - cx() - 60)
        pending.stop = { from: camera, distance, time: 1.5 } // a last sprint: the page is ready and waiting
        props.push({ kind: 'home', x: camera + cx() + distance + 270 })
        enter('arrive')
      }
    } else if (state === 'arrive') {
      goal = poses.skate(0.9)
      const s = clamp(since / pending.stop.time)
      camera = pending.stop.from + pending.stop.distance * (2 * s - s * s) // brakes evenly to a stop at the door
      speed = 0
      goal.drag = 1 - s
      goal.lean = lerp(0.2, -0.16, bump(s))
      if (s >= 1) { gear = ''; cargo = false; startJump('ollie', 60, 0.45); bit('board', cx() - 20, groundY(cx()) - 14, -40, 0, 9, 1, CORAL); enter('deliver') }
    } else if (state === 'deliver') {
      goal = poses.deliver(since)
      if (since > 0.9) pending.arrive?.()
    } else if (state === 'crash') {
      speed = pending.speed * (1 - clamp(since / 1.05)) ** 1.5
      shift = 150 * smooth(since / 1.05)
      goal = since < 1.02 ? poses.tumble(since) : poses.sit(since)
      spin = since < 1.02 ? TAU * smooth(since / 0.98) : 0
      const hop = (at, end, tall) => since > at && since < end ? 4 * tall * ((since - at) / (end - at)) * (1 - (since - at) / (end - at)) : 0
      pending.lift = hop(0, 0.68, 175) + hop(0.68, 1.02, 46)
      for (const at of [0.68, 1.02]) {
        if (since >= at && since - dt < at) {
          burst(cx(), groundY(cx()), '#ffffff', 9)
          for (let i = 0; i < 9; i++) bit('puff', cx() + (Math.random() - 0.5) * 60, groundY(cx()) - 6, (Math.random() - 0.4) * 260, -50 - Math.random() * 120, 0.6, 12 + Math.random() * 14, colors().dust)
        }
      }
      if (since > 1.7) pending.crash?.()
    }

    if (jump) {
      jump.t += dt / jump.time
      goal = jump.t < 0.92 ? poses[jump.kind]() : { ...goal, hipY: goal.hipY + 14, squash: 0.84 }
      if (state === 'deliver') goal = poses.deliver(0)
      if (jump.t >= 1) {
        const y = groundY(cx())
        burst(cx(), y, colors().wind)
        for (let i = 0; i < 6; i++) bit('puff', cx() + (Math.random() - 0.5) * 70, y - 4, -speed * 0.4 + (Math.random() - 0.5) * 160, -40 - Math.random() * 90, 0.45, 8 + Math.random() * 10, colors().dust)
        body.squash = 0.78; body.hipY += 12
        jump = null
      }
    }
    settle(body, goal, 1 - Math.exp(-dt * (jump || state === 'crash' ? 17 : 11)))
    swing += ((jump ? -0.3 + jump.t * 0.7 : speed / FULL_SPEED * 0.12 + Math.sin(time * 7) * 0.05 * (speed / FULL_SPEED)) - swing) * (1 - Math.exp(-dt * 9))

    // dust, spray and wind
    const pace = speed / FULL_SPEED
    if (pace > 0.35 && !jump && state === 'ride' && Math.random() < dt * (snowy() > 0.5 ? 70 : 16)) {
      const spray = snowy() > 0.5
      bit('puff', cx() - 44, groundY(cx() - 44) - 4, -speed * (0.45 + Math.random() * 0.3), -(spray ? 90 + Math.random() * 190 : 20 + Math.random() * 40), spray ? 0.6 : 0.4, spray ? 6 + Math.random() * 11 : 5 + Math.random() * 6, colors().dust, 260)
    }
    if (Math.random() < dt * 7 * pace) winds.push({ x: W + 60, y: 60 + Math.random() * (H - 260), length: 90 + Math.random() * 190, pace: 1.5 + Math.random() * 0.9, curl: Math.random() < 0.3, size: 3 + Math.random() * 3 })
    for (const w of winds) w.x -= (speed * w.pace + 700) * dt
    winds = winds.filter((w) => w.x > -w.length - 120)
    for (const b of bits) { b.age += dt; b.vy += b.pull * dt; b.x += (b.vx - (b.kind === 'puff' || b.kind === 'dash' ? 0 : speed * 0.6)) * dt; b.y += b.vy * dt; b.turn += b.roll * dt * (b.kind === 'board' && !b.pull ? 0 : 1) }
    bits = bits.filter((b) => b.age < b.life)
    blockers = blockers.filter((b) => b.x - camera > -120)

    layers.back.next ??= width < NARROW ? 0 : W * 0.56 // leaves open sky behind the words
    for (const layer of Object.values(layers)) {
      while (layer.next - camera * layer.par < W + 260) {
        const kind = snowy() > 0.5 ? 'pine' : 'house'
        layer.items.push({ kind, x: layer.next, seed: Math.floor(layer.next) + 11 })
        layer.next += layer.gap * (0.75 + noise(layer.next) * 0.6)
      }
      layer.items = layer.items.filter((i) => i.x - camera * layer.par > -320)
    }
  }

  const bump = (s) => Math.sin(clamp(s) * Math.PI)

  function ridge(par, base, tall, color, rough) {
    const snow = snowy(), tilt = snow * 0.05
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(-10, H)
    for (let sx = -10; sx <= W + 20; sx += 14) {
      const x = (camera * par + sx) / rough
      const round = Math.sin(x) * 0.5 + Math.sin(x * 2.3 + 1) * 0.25 + 0.6
      const peak = (1 - Math.abs(((x * 0.55) % 1 + 1) % 1 * 2 - 1)) * 1.5 + (1 - Math.abs(((x * 1.27 + 0.3) % 1 + 1) % 1 * 2 - 1)) * 0.4
      ctx.lineTo(sx, base - tall * lerp(round, peak, snow) + tilt * (sx - W / 2))
    }
    ctx.lineTo(W + 20, H)
    ctx.fill()
  }

  function draw() {
    const c = colors(), snow = snowy(), night = nightly(), x = cx()
    const sky = ctx.createLinearGradient(0, 0, 0, H - 100)
    sky.addColorStop(0, c.sky); sky.addColorStop(1, c.low)
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, W + 1, H + 1)

    if (night > 0) {
      ctx.globalAlpha = night
      for (let i = 0; i < 60; i++) blob(ctx, noise(i) * W, noise(i + 90) * H * 0.6, 1 + noise(i + 7) * 1.4, 1 + noise(i + 7) * 1.4, `rgba(255,255,255,${0.25 + 0.4 * Math.abs(Math.sin(time * 1.4 + i))})`)
      ctx.globalAlpha = 1
    }
    // the sun stands behind him in the morning, sinks through the afternoon, and comes back as a small moon
    if (night < 0.5) blob(ctx, lerp(x, W * 0.76, ramp(shown, 0, 0.35)), lerp(H - 300, H * 0.42, ramp(shown, 0, 0.35)) + ramp(shown, 0.55, 0.88) * H * 0.7, lerp(235, 120, ramp(shown, 0, 0.35)), lerp(235, 120, ramp(shown, 0, 0.35)), c.disc)
    if (night > 0) { const y = lerp(H * 0.8, H * 0.2, night); blob(ctx, W * 0.74, y, 58, 58, c.disc); blob(ctx, W * 0.74 - 16, y - 10, 12, 12, c.cloud); blob(ctx, W * 0.74 + 18, y + 16, 8, 8, c.cloud) }

    for (const item of layers.clouds.items) {
      const sx = item.x - (camera + time * 90) * 0.05, y = 60 + noise(item.seed) * H * 0.3, s = 0.6 + noise(item.seed + 4) * 0.7
      box(ctx, sx - 90 * s, y, 180 * s, 34 * s, 17 * s, c.cloud); blob(ctx, sx - 22 * s, y + 4 * s, 38 * s, 32 * s, c.cloud); blob(ctx, sx + 34 * s, y + 8 * s, 26 * s, 22 * s, c.cloud)
    }

    ridge(0.1, H - 190, 150 + snow * 120, c.far, 260)
    ridge(0.24, H - 140, 90 + snow * 70, c.mid, 190)
    for (const item of layers.back.items) stand(item, camera * layers.back.par, c, night, 10)
    const ground = (offset, color) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(-10, H + 200)
      for (let sx = -10; sx <= W + 24; sx += 12) ctx.lineTo(sx, groundY(sx) + offset)
      ctx.lineTo(W + 24, H + 200)
      ctx.fill()
    }
    for (const item of layers.lamps.items) if (snow < 0.5) stand({ ...item, kind: 'lamp' }, camera, c, night, 0)
    ground(0, c.edge)
    ground(lerp(13, 20, snow), c.ground)
    for (const item of [...props, ...blockers]) if (item.x !== null) stand(item, camera, c, night, 3)

    drawBits('puff')
    const y = groundY(x), slope = Math.atan2(groundY(x + 34) - groundY(x - 34), 68)
    const air = jump ? 4 * jump.tall * jump.t * (1 - jump.t) : state === 'crash' ? pending.lift : 0
    const turn = jump?.kind === 'flip' ? -TAU * smooth(jump.t) : state === 'crash' ? spin : 0
    ctx.globalAlpha = 0.2 * (1 - clamp(air / 260))
    blob(ctx, x, y + 5, 58 * (1 - air / 500), 8, INK, slope)
    ctx.globalAlpha = 1

    if (jump?.kind === 'flip' && jump.t > 0.12) { // the swoosh a flip leaves behind
      const end = turn - Math.PI / 2
      ctx.strokeStyle = c.wind; ctx.lineCap = 'round'
      for (const [r, w, a] of [[142, 7, 1.5], [124, 4, 1]]) { ctx.lineWidth = w * bump(jump.t); ctx.beginPath(); ctx.arc(x, y - air - 92, r, end + 0.5, end + 0.5 + a * bump(jump.t)); ctx.stroke() }
    }
    ctx.save()
    ctx.translate(x, y - air)
    ctx.rotate(slope * (1 - clamp(air / 90)))
    ctx.translate(0, -88); ctx.rotate(turn); ctx.translate(0, 88)
    drawPostman(ctx, body, time, { gear, cargo, swing, flip: jump?.kind === 'kickflip' ? TAU * smooth(clamp((jump.t - 0.12) / 0.66)) : 0, tilt: jump?.kind === 'ollie' && gear === 'board' ? -0.3 * bump(jump.t * 1.6) : 0 })
    ctx.restore()

    if (state === 'crash' && since > 1.05) { // stars round his head
      for (let i = 0; i < 4; i++) star(x - 14 + Math.cos(time * 4 + i * TAU / 4) * 54, y - 150 + Math.sin(time * 4 + i * TAU / 4) * 13, 9, SUN)
    }
    if (state === 'deliver' && since > 0.25) { // rays off the book
      ctx.strokeStyle = SUN; ctx.lineWidth = 6; ctx.lineCap = 'round'
      for (let i = 0; i < 9; i++) { const a = Math.PI + (i + 0.5) / 9 * Math.PI, r = 92 + Math.sin(time * 9 + i) * 7; ctx.beginPath(); ctx.moveTo(x + 4 + Math.cos(a) * r, y - 222 + Math.sin(a) * r); ctx.lineTo(x + 4 + Math.cos(a) * (r + 24), y - 222 + Math.sin(a) * (r + 24)); ctx.stroke() }
    }
    if (paper && paper.t < 1) {
      const t = smooth(paper.t), from = { x: paper.x / k, y: paper.y / k }, to = { x: x - 12, y: y - 72 }
      ctx.save()
      ctx.translate(lerp(from.x, to.x, t), lerp(from.y, to.y, t) - bump(t) * 130)
      ctx.rotate(t * TAU); ctx.scale(lerp(1.5, 0.7, t), lerp(1.5, 0.7, t))
      box(ctx, -22, -29, 44, 58, 4, '#ffffff'); for (const row of [-16, -5, 6]) box(ctx, -13, row, 26, 4, 2, '#c9d3ff')
      ctx.restore()
    }
    if (state === 'notice') { // where the file goes
      ctx.strokeStyle = c.wind; ctx.lineWidth = 5; ctx.lineCap = ctx.lineJoin = 'round'
      const dip = Math.sin(time * 7) * 6
      ctx.beginPath(); ctx.moveTo(x - 88, y - 176 + dip); ctx.quadraticCurveTo(x - 84, y - 122 + dip, x - 54, y - 92 + dip); ctx.moveTo(x - 77, y - 94 + dip); ctx.lineTo(x - 53, y - 91 + dip); ctx.lineTo(x - 56, y - 116 + dip); ctx.stroke()
    }
    drawBits('dash', 'paper', 'board')

    for (const w of winds) {
      ctx.strokeStyle = c.wind; ctx.lineWidth = w.size; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(w.x + w.length, w.y); ctx.lineTo(w.x, w.y)
      if (w.curl) ctx.bezierCurveTo(w.x - 46, w.y, w.x - 46, w.y - 40, w.x - 16, w.y - 36), ctx.quadraticCurveTo(w.x + 4, w.y - 30, w.x - 8, w.y - 16)
      ctx.stroke()
    }
    ctx.fillStyle = c.near // blurred-by streaks of foreground
    for (let i = 0; i < 9; i++) { const span = W + 700, sx = ((i * 397 - camera * 1.7) % span + span) % span - 350; ctx.beginPath(); ctx.ellipse(sx, H + 16, 120 + noise(i) * 130, 34 + noise(i + 5) * 34, 0, 0, TAU); ctx.fill() }
  }

  function stand(item, offset, c, night, sink) {
    const sx = item.x - offset
    if (sx < -420 || sx > W + 420) return
    ctx.save()
    ctx.translate(sx, groundY(sx) + sink)
    scenery[item.kind](ctx, c, item.seed ?? 1, night, time)
    ctx.restore()
  }

  function star(x, y, r, color) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, d = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d) }
    ctx.fill()
  }

  function drawBits(...kinds) {
    for (const b of bits) {
      if (!kinds.includes(b.kind)) continue
      const left = 1 - b.age / b.life
      if (b.kind === 'puff') blob(ctx, b.x, b.y, b.size * (0.4 + left * 0.6) * Math.min(1, left * 3), b.size * (0.4 + left * 0.6) * Math.min(1, left * 3), b.color)
      else if (b.kind === 'dash') {
        const speedNow = Math.hypot(b.vx, b.vy) || 1
        ctx.strokeStyle = b.color; ctx.lineWidth = b.size * left; ctx.lineCap = 'round'
        ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x + b.vx / speedNow * 24 * left, b.y + b.vy / speedNow * 24 * left); ctx.stroke()
      } else if (b.kind === 'board') drawBoard(ctx, b.x, Math.min(b.y, groundY(b.x) - 14), b.pull ? b.turn : 0)
      else {
        const rest = groundY(b.x) - 4, landed = b.y >= rest
        ctx.save(); ctx.translate(b.x + (landed ? 0 : Math.sin(b.age * 6 + b.roll) * 16), Math.min(b.y, rest)); ctx.rotate(landed ? 0 : b.turn); ctx.scale(1, landed ? 0.3 : Math.abs(Math.cos(b.age * 5 + b.roll)) * 0.8 + 0.2)
        box(ctx, -14, -18, 28, 36, 2, b.color); box(ctx, -8, -10, 16, 3, 1, '#c9d3ff'); box(ctx, -8, -3, 16, 3, 1, '#c9d3ff'); ctx.restore()
        if (landed) { b.vx = 0; b.vy = 0; b.pull = 0 }
      }
    }
  }

  function tick(now) {
    frame = requestAnimationFrame(tick)
    let behind = Math.min((now - previous) / 1000 || 0, 1)
    previous = now
    if (!canvas.clientWidth) return
    if (state === 'idle' && canvas.clientWidth !== width) reset() // lay the street out again, clear of the words
    else resize()
    if (!calm.matches) for (; behind > 0; behind -= 0.05) update(Math.min(behind, 0.05)) // small steps, but real time on a slow screen
    draw()
  }

  /** With reduced motion there is no journey: jump straight to a still picture of the outcome. */
  function still(next, goal) {
    resize()
    enter(next)
    body = goal
    camera = 0
    if (props[0]) props[0].x = cx() + 170
  }

  reset()
  frame = requestAnimationFrame(tick)

  return {
    point(x, y) { cursor = { x, y } },
    hover(on) {
      if (state === 'idle' && on) enter('notice')
      if (state === 'notice' && !on) enter('idle')
    },
    /** Takes the paper from (x, y) and sets off. */
    ride(x, y) {
      reset()
      if (calm.matches) { cargo = true; return still('idle', pose({ smile: 1 })) }
      paper = { x, y, t: 0 }
      enter('catch')
    },
    progress(value) { target = Math.max(target, value) },
    arrive() {
      target = 1
      if (calm.matches || document.hidden) return Promise.resolve() // a hidden page draws nothing, so nobody would arrive
      return new Promise((resolve) => { pending.arrive = resolve })
    },
    crash() {
      if (calm.matches || document.hidden) { cargo = false; still('idle', poses.sit(0)); return Promise.resolve() }
      return new Promise((resolve) => { pending.crash = resolve })
    },
    reset,
    destroy() { cancelAnimationFrame(frame) },
  }
}
