/**
 * Runs inside the page, before its own scripts. Time stands still until `__reel.step(ms)`:
 * timers, animation frames, CSS animations and transitions, `Date` and `performance.now()`
 * then all move by the same amount, however long the machine needs to draw the result.
 */
export function installClock() {
  if (window.__reel) return
  const realFrame = window.requestAnimationFrame.bind(window)
  const realTimeout = window.setTimeout.bind(window)
  const RealDate = Date
  const epoch = RealDate.now()
  let now = 0
  let id = 0
  let frames = new Map()
  const timers = new Map()

  performance.now = () => now
  Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get: () => now })
  window.Date = class extends RealDate {
    constructor(...args) {
      if (args.length) super(...args)
      else super(epoch + now)
    }
    static now() { return epoch + now }
  }

  window.requestAnimationFrame = (callback) => (frames.set(++id, callback), id)
  window.cancelAnimationFrame = (key) => void frames.delete(key)
  const add = (callback, delay, args, every) => {
    timers.set(++id, { at: now + delay, callback, args, every })
    return id
  }
  window.setTimeout = (callback, delay, ...args) => add(callback, Math.max(0, Number(delay) || 0), args)
  window.setInterval = (callback, delay, ...args) => {
    const every = Math.max(1, Number(delay) || 0)
    return add(callback, every, args, every)
  }
  window.clearTimeout = window.clearInterval = (key) => void timers.delete(key)

  // A callback that throws is reported like any uncaught error; the clock goes on.
  const run = (callback, args) => {
    try {
      if (typeof callback === "function") callback(...args)
    } catch (error) {
      window.reportError(error)
    }
  }
  const runTimers = (until) => {
    for (let guard = 0; guard < 10000; guard++) {
      let next
      for (const [key, timer] of timers) if (timer.at <= until && (!next || timer.at < next[1].at)) next = [key, timer]
      if (!next) break
      const [key, timer] = next
      now = Math.max(now, timer.at)
      if (timer.every) timer.at += timer.every
      else timers.delete(key)
      run(timer.callback, timer.args)
    }
    now = until
  }
  /** Animations taken over from the browser, as opposed to those the page itself paused. */
  const held = new WeakSet()
  const endOf = (animation) => Number(animation.effect?.getComputedTiming().endTime ?? Infinity)
  // New ones are stopped at their start, so that no real time leaks into them between two steps.
  const holdAnimations = () => {
    for (const animation of document.getAnimations()) {
      // (Scroll-driven ones follow the scroll position, not the clock.)
      if (held.has(animation) || animation.playState !== "running" || animation.timeline !== document.timeline) continue
      held.add(animation)
      animation.pause()
      animation.currentTime = animation.playbackRate < 0 ? endOf(animation) : 0
    }
  }
  realFrame(function watch() {
    holdAnimations()
    realFrame(watch)
  })
  const moveAnimations = (ms) => {
    holdAnimations()
    for (const animation of document.getAnimations()) {
      if (!held.has(animation) || animation.playState === "finished") continue
      const at = Number(animation.currentTime ?? 0) + ms * animation.playbackRate
      // `finish` also sends `transitionend` and `animationend`, which paused animations never do.
      if (animation.playbackRate < 0 ? at <= 0 : at >= endOf(animation)) animation.finish()
      else animation.currentTime = at
    }
  }

  window.__reel = {
    now: () => now,
    step: (ms) =>
      new Promise((done) => {
        runTimers(now + ms)
        moveAnimations(ms)
        const batch = frames
        frames = new Map()
        for (const callback of batch.values()) run(callback, [now])
        // Let promises and message channels (React's scheduler) finish, then one real frame.
        realTimeout(() => realFrame(() => done()), 0)
      }),
  }
}
