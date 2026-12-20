import { keyCaps } from "./overlay.mjs"

/** What a scene's `run` gets: a pointer, a keyboard and time, all recorded frame by frame. */
const ease = (p) => p * p * p * (p * (6 * p - 15) + 10) // minimum jerk: how a hand moves

export function createStage({ page, evaluate, step, ms, cursor, camera, overlay, keys }) {
  let at = [0, 0]
  let placed = false // until then there is no pointer to follow
  let held = false

  const put = async (x, y) => {
    at = [x, y]
    placed = true
    await page.mouse.move(x, y)
    if (cursor) await evaluate(([px, py]) => window.__reelCursor?.at(px, py), at)
  }
  /** A selector (its centre), `[x, y]`, or `{ on: selector, x, y }` with an offset from the centre. */
  const point = async (target) => {
    if (Array.isArray(target)) return target
    const { on, x = 0, y = 0 } = typeof target === "string" ? { on: target } : target
    const box = await page.locator(on).first().boundingBox({ timeout: 5000 })
    if (!box) throw new Error(`Nothing visible matches ${on}`)
    return [box.x + box.width / 2 + x, box.y + box.height / 2 + y]
  }
  const over = async (duration, draw) => {
    const count = Math.max(1, Math.round(duration / ms))
    for (let i = 1; i <= count; i++) {
      await draw(i / count)
      await step()
    }
  }

  // (Every input is followed by a frame, so that a scene may end with one.)
  const stage = {
    page,
    state: () => ({ at, held, placed }),
    place: async (target) => put(...(await point(target))),
    wait: (duration) => over(duration, () => {}),
    /** Glides there. Without a duration, farther takes longer. */
    move: async (target, duration) => {
      const [fromX, fromY] = at
      const [x, y] = await point(target)
      const far = Math.hypot(x - fromX, y - fromY)
      if (far < 0.5) return
      // A hand draws a slight arc, unless it is dragging something.
      const bend = held ? 0 : Math.min(18, far * 0.07)
      await over(duration ?? Math.min(900, 260 + far * 1.1), (p) => {
        const e = ease(p)
        const arc = Math.sin(Math.PI * e) * bend
        return put(fromX + (x - fromX) * e + ((y - fromY) / far) * arc, fromY + (y - fromY) * e - ((x - fromX) / far) * arc)
      })
    },
    down: async () => {
      held = true
      await page.mouse.down()
      if (cursor) await evaluate(() => window.__reelCursor?.down())
      await step()
    },
    up: async () => {
      held = false
      await page.mouse.up()
      if (cursor) await evaluate(() => window.__reelCursor?.up())
      await step()
    },
    click: async (target, duration) => {
      if (target) await stage.move(target, duration)
      await stage.wait(80)
      await stage.down()
      await stage.wait(100)
      await stage.up()
    },
    /** Presses, pulls to `to`, lets go. */
    drag: async (from, to, duration = 700) => {
      await stage.move(from)
      await stage.down()
      await stage.wait(160)
      await stage.move(to, duration)
      await stage.wait(120)
      await stage.up()
    },
    type: async (text, { delay = 110 } = {}) => {
      for (const letter of text) {
        await page.keyboard.type(letter)
        await stage.wait(delay)
      }
    },
    press: async (key) => {
      if (keys) {
        await keys(keyCaps(key))
        await stage.wait(180) // seen first, then felt
      }
      await page.keyboard.press(key)
      await step()
    },
    /** Brings the camera closer. `follow` then keeps the pointer in view. */
    zoom: async (target, { level = 2, duration = 900 } = {}) => {
      const [x, y] = await point(target)
      const { width, height } = page.viewportSize()
      if (x < 0 || y < 0 || x > width || y > height) {
        const name = typeof target === "string" ? target : JSON.stringify(target)
        throw new Error(`Cannot zoom to ${name}: it is outside the visible part of the page. Bring it into view with scroll() first`)
      }
      camera.to({ x, y, zoom: level }, duration, placed ? at : undefined)
      await stage.wait(duration)
    },
    zoomOut: async (duration = 900) => {
      camera.reset(duration)
      await stage.wait(duration)
    },
    follow: (on = true) => camera.follow(on),
    caption: async (text, options) => {
      await overlay()
      await evaluate(([words, how]) => window.__reelOverlay.caption(words, how), [text, options])
      await step()
    },
    scroll: async (by, duration = 900) => {
      const from = await evaluate(() => window.scrollY)
      await over(duration, (p) => evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), from + by * ease(p)))
    },
  }
  return stage
}
