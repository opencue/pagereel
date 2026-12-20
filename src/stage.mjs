/** What a scene's `run` gets: a pointer, a keyboard and time, all recorded frame by frame. */
const ease = (p) => p * p * p * (p * (6 * p - 15) + 10) // minimum jerk: how a hand moves

export function createStage({ page, step, ms, cursor }) {
  let at = [0, 0]
  let held = false

  const put = async (x, y) => {
    at = [x, y]
    await page.mouse.move(x, y)
    if (cursor) await page.evaluate(([px, py]) => window.__reelCursor?.at(px, py), at)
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
    state: () => ({ at, held }),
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
      if (cursor) await page.evaluate(() => window.__reelCursor?.down())
      await step()
    },
    up: async () => {
      held = false
      await page.mouse.up()
      if (cursor) await page.evaluate(() => window.__reelCursor?.up())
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
      await page.keyboard.press(key)
      await step()
    },
    scroll: async (by, duration = 900) => {
      const from = await page.evaluate(() => window.scrollY)
      await over(duration, (p) => page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), from + by * ease(p)))
    },
  }
  return stage
}
