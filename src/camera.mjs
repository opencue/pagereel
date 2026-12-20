const clamp = (x, min, max) => Math.max(min, Math.min(max, x))

function finite(values) {
  for (const [name, value] of Object.entries(values)) {
    if (!Number.isFinite(value)) throw new Error("Camera " + name + " must be finite")
  }
}

export function createCamera({ width, height, ms }) {
  finite({ width, height, ms })
  if (Math.min(width, height, ms) <= 0) throw new Error("Camera width, height and ms must be positive")

  const crop = (x, y, zoom) => {
    const w = width / zoom
    const h = height / zoom
    return { x: clamp(x, 0, width - w), y: clamp(y, 0, height - h), width: w, height: h, zoom }
  }
  let current = crop(0, 0, 1)
  let previous = current
  let move
  let following = false
  let last // where the pointer was
  let resting = null // where the pointer was when a zoom was asked for: that holds until it moves

  function to({ x, y, zoom = 2 }, duration = 900, pointer = last) {
    finite({ x, y, zoom, duration })
    zoom = clamp(zoom, 1, 6)
    resting = String(pointer)
    const end = crop(x - width / zoom / 2, y - height / zoom / 2, zoom)
    if (duration <= 0) {
      current = previous = end
      move = null
      return
    }
    const frames = Math.max(1, Math.round(duration / ms))
    const start = current
    const dx = start.x - previous.x
    const dy = start.y - previous.y
    const dz = Math.log(start.zoom / previous.zoom)
    const ratio = Math.log(end.zoom / start.zoom)
    let frame = 0
    move = () => {
      if (++frame >= frames) {
        move = null
        return end
      }
      const t = frame / frames
      const p = t ** 3 * (10 + t * (6 * t - 15))
      // Match pan to crop size so the target travels straight on screen.
      const pan = ratio ? Math.expm1(-ratio * p) / Math.expm1(-ratio) : p
      // Fade the last frame's velocity quickly, even on a long reversal.
      const carry = frame * (1 - p) / (1 + (frame * ms / 90) ** 2)
      const z = start.zoom * Math.exp(ratio * p + dz * carry)
      return crop(start.x + (end.x - start.x) * pan + dx * carry,
        start.y + (end.y - start.y) * pan + dy * carry, clamp(z, 1, 6))
    }
  }

  function fit({ x, y, width: w, height: h }, { padding = 48, max = 3 } = {}, duration) {
    finite({ x, y, width: w, height: h, padding, max })
    if (w < 0 || h < 0 || padding < 0) throw new Error("Camera box and padding must be non-negative")
    const zoom = Math.min(max, width / (w + 2 * padding), height / (h + 2 * padding))
    to({ x: x + w / 2, y: y + h / 2, zoom }, duration)
  }

  /** `at` is the pointer, if there is one yet. */
  function step(at) {
    const [x, y] = at ?? []
    if (at) finite({ x, y })
    if (String(at) !== resting) resting = null
    const [lastX, lastY] = last ?? []
    last = at && [x, y]
    previous = current
    if (move) {
      current = move()
      if (!move) previous = current
    } else if (at && following && resting === null && current.zoom > 1) {
      const drift = (at, size, point, limit, before) => {
        const target = clamp(at, point - size * 0.7, point - size * 0.3)
        const eased = at + (clamp(target, 0, limit - size) - at) * (1 - Math.exp(-ms / 140))
        // Once in the picture it never leaves; from outside the camera comes gently.
        return before >= at && before <= at + size ? clamp(eased, point - size * 0.92, point - size * 0.08) : eased
      }
      current = crop(drift(current.x, current.width, x, width, lastX),
        drift(current.y, current.height, y, height, lastY), current.zoom)
    }
  }

  return {
    to, fit, step,
    reset: (duration) => to({ x: width / 2, y: height / 2, zoom: 1 }, duration),
    follow(on) {
      if (typeof on !== "boolean") throw new Error("Camera follow expects a boolean")
      following = on
    },
    view: () => ({ ...current }),
    moving: () => Boolean(move)
  }
}
