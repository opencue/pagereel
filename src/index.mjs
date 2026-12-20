import { access, mkdir, mkdtemp, realpath, rm, rmdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { chromium } from "playwright-core"
import { createCamera } from "./camera.mjs"
import { installClock } from "./clock.mjs"
import { installCursor } from "./cursor.mjs"
import { encoder } from "./encode.mjs"
import { drawFrame } from "./frame.mjs"
import { installOverlay } from "./overlay.mjs"
import { serve } from "./serve.mjs"
import { createStage } from "./stage.mjs"

const DEFAULTS = { width: 960, height: 540, scale: 2, fps: 50, quality: 90, formats: ["webp"], cursor: {}, args: [] }

/** Gives a config its types in an editor. */
export const defineReel = (config) => config

async function launch({ browser, args }) {
  const options = { headless: true, args: ["--hide-scrollbars", "--force-color-profile=srgb", "--enable-unsafe-swiftshader", ...args] }
  if (browser) return chromium.launch({ ...options, executablePath: browser })
  try {
    return await chromium.launch({ ...options, channel: "chrome" })
  } catch {
    return chromium.launch(options) // the one `npx playwright install chromium` puts there
  }
}

async function recordScene(browser, base, name, scene, options) {
  const set = { ...DEFAULTS, ...options, ...scene }
  const ms = 1000 / set.fps
  const context = await browser.newContext({ viewport: { width: set.width, height: set.height }, deviceScaleFactor: set.scale, colorScheme: set.colorScheme ?? "light" })
  let video
  let folder
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(30000)
    const errors = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.addInitScript(installClock)
    const address = new URL(scene.path ?? "", base).href
    // Also for the pages a scene goes on to.
    const visits = []
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) visits.push(request)
    })
    const arrive = async () => {
      // A redirect adds its next request before its own answer gets here.
      for (let request; (request = visits.shift()); ) {
        let timer
        const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${request.url()} did not load`)), 30000) })
        const answer = request.response().then(async (response) => (await response?.finished(), response))
        const response = await Promise.race([answer, late]).finally(() => clearTimeout(timer))
        const failure = request.failure()?.errorText ?? "no answer"
        // Aborted: another page took over, or it was a download.
        if (!response && !failure.includes("ERR_ABORTED")) throw new Error(`${request.url()}: ${failure}`)
        if (response?.status() >= 400) throw new Error(`${request.url()} answered ${response.status()}`)
        await page.waitForLoadState("load")
      }
    }
    await page.goto(address, { waitUntil: "load" })
    await arrive()
    await page.evaluate(() => document.fonts.ready.then(() => {}))

    const cdp = await context.newCDPSession(page)
    let frames = 0
    let stage
    const pointer = { attributes: {}, size: 20, ...set.cursor }
    const evaluate = async (script, value) => {
      for (let tries = 0; ; tries++) {
        try {
          return await page.evaluate(script, value)
        } catch (error) {
          // A link or a form went to another page meanwhile: go on there.
          if (tries === 3 || !/context was destroyed|navigat/i.test(error.message)) throw error
          await page.waitForLoadState("load")
        }
      }
    }
    const camera = createCamera({ width: set.width, height: set.height, ms })
    const view = () => {
      const now = camera.view()
      return now.zoom > 1 ? now : { x: 0, y: 0, ...page.viewportSize(), zoom: 1 } // a scene may have resized the page
    }
    let words // what the overlay shows, for the next page
    const overlay = () => evaluate(installOverlay, { attributes: pointer.attributes, ...set.overlay, state: words })
    const showOverlay = async () => {
      if (await evaluate(() => Boolean(window.__reelOverlay))) return
      await overlay()
      words = await evaluate(() => window.__reelOverlay.state())
    }
    // Counted here: the page that showed the keys may be gone by then.
    let keysLeft = 0
    const showKeys = async (caps) => {
      await showOverlay()
      await evaluate((list) => window.__reelOverlay.keys(list), caps)
      keysLeft = Math.ceil(1100 / ms)
    }
    const hideKeys = async () => {
      if (keysLeft && --keysLeft === 0) {
        await showOverlay()
        await evaluate(() => window.__reelOverlay.keys(null))
      }
    }
    const tick = async (fresh) => {
      const [shown, said, scroll] = await evaluate(async ([by, fresh, view]) => {
        window.__reelOverlay?.view(view)
        // A page that is still loading starts once it has: `fresh` comes after that.
        const begun = window.__reel.steps > 0
        if (fresh ? !begun : begun || document.readyState === "complete") await window.__reel.step(by)
        return [Boolean(window.__reelCursor), window.__reelOverlay?.state(), [window.scrollX, window.scrollY]]
      }, [ms, fresh, view()])
      scrolled = scroll
      if (said) words = said
      else if (words) {
        await overlay()
        await evaluate((now) => window.__reelOverlay.view(now), view())
      }
      if (set.cursor && stage && !shown) await evaluate(installCursor, { ...pointer, ...stage.state() })
    }
    // The page notices nothing of this: no resize, and clicks still land. A screenshot's `clip` would
    // zoom too, but its size in pixels changes with the zoom.
    // Needed without a zoom as well: a screenshot has one pixel per CSS pixel otherwise, whatever the scale.
    let seen
    let scrolled = [0, 0]
    const look = async (view) => {
      const { scale } = set
      const { width, height } = page.viewportSize() // a scene may have changed it
      const zoomed = view.zoom > 1
      if (width !== set.width || height !== set.height) {
        if (zoomed || set.frame) throw new Error("To zoom or use a frame, give the scene its `width` and `height` instead of page.setViewportSize")
      }
      // The camera looks at what is scrolled into view, the viewport lies on the whole document.
      // Measured: its scale and the camera's offset count in device pixels, the scroll offset does not.
      const viewport = zoomed ? { viewport: { x: view.x * scale + scrolled[0], y: view.y * scale + scrolled[1], width, height, scale: view.zoom / scale } } : {}
      const metrics = { width, height, deviceScaleFactor: scale, mobile: false, ...viewport }
      const now = JSON.stringify(metrics)
      if (now === seen) return
      seen = now
      await cdp.send("Emulation.setDeviceMetricsOverride", metrics)
    }
    const draw = async () => {
      const time = frames * ms
      if (video && scene.onFrame) await scene.onFrame({ page, time, progress: scene.length ? Math.min(1, time / scene.length) : 0 })
      if (stage) {
        const { at, placed } = stage.state()
        camera.step(placed ? at : undefined)
      }
      await hideKeys()
      await tick(false)
      // The reel stands still while another page loads, however long the network takes,
      // and the new one starts with a single step.
      while (visits.length) {
        await arrive()
        await tick(true)
      }
      if (!video) return
      await look(view())
      const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 97, optimizeForSpeed: true })
      await video.write(Buffer.from(data, "base64"))
      frames++
    }
    // One at a time, also when a scene moves and types at once.
    let last = Promise.resolve()
    const step = () => (last = last.then(draw))
    if (scene.ready) {
      const limit = Date.now() + 30000
      const check = `(() => { const ready = ${typeof scene.ready === "function" ? `(${scene.ready})()` : `(${scene.ready})`}; return typeof ready?.then === "function" ? "promise" : Boolean(ready) })()`
      for (let ready; (ready = await page.evaluate(check)) !== true; ) {
        // It could only settle while the clock moves, and the clock waits for it.
        if (ready === "promise") throw new Error(`"ready" must answer at once, not with a promise`)
        if (Date.now() > limit) throw new Error(`"ready" did not become true in 30 s`)
        await step()
      }
    }
    if (set.cursor) await page.evaluate(installCursor, pointer)
    stage = createStage({ page, evaluate, step, ms, cursor: Boolean(set.cursor), camera, overlay: showOverlay, keys: set.keys && showKeys })
    if (scene.start) await stage.place(scene.start)
    if (scene.prepare) await scene.prepare(stage)
    await stage.wait(400)

    const file = join(set.out, name)
    let frame
    if (set.frame) {
      folder = await mkdtemp(join(tmpdir(), "pagereel-"))
      frame = await drawFrame(browser, { width: set.width, height: set.height, scale: set.scale, frame: set.frame === true ? {} : set.frame, folder, base: address })
    }
    video = encoder({ file, fps: set.fps, frame, width: set.outputWidth ?? frame?.width ?? set.width * set.scale, formats: set.formats, quality: set.quality, sheet: set.sheet })
    await scene.run?.(stage)
    // Back where it began, so the loop has no jump.
    if (scene.start && scene.loop !== false) await stage.move(scene.start)
    if (scene.length) {
      const total = Math.round(scene.length / ms)
      if (frames > total) console.warn(`${name}: the scene takes ${Math.round(frames * ms)} ms, longer than its length of ${scene.length} ms`)
      while (frames < total) await step()
    }
    if (!frames) throw new Error("the scene has no frames: give it a `run` or a `length`")
    await arrive()
    await video.finish()
    await context.close() // after this the page can report nothing more
    if (errors.length && !set.ignoreErrors) throw new Error(`the page reported an error: ${errors.join("; ")}`)
    await video.publish()
    return { name, frames, seconds: (frames * ms) / 1000, errors, files: set.formats.map((format) => `${file}.${format}`) }
  } catch (error) {
    await video?.abort()
    throw new Error(`${name}: ${error.message}`, { cause: error })
  } finally {
    await context.close()
    if (folder) await rm(folder, { recursive: true, force: true })
  }
}

/** Two scenes must not write the same file, also through a link or where `Demo` and `demo` are one. */
async function apart(scenes, set) {
  const folders = new Map()
  const look = async (path) => {
    await mkdir(path, { recursive: true })
    const real = await realpath(path)
    const probe = await mkdtemp(join(real, ".pagereel-Aa"))
    const folds = await access(join(real, basename(probe).toLowerCase())).then(() => true, () => false)
    await rmdir(probe)
    return { real, folds }
  }
  const files = new Map()
  for (const [name, scene] of scenes) {
    const { out, formats, sheet } = { ...DEFAULTS, ...set, ...scene }
    const path = resolve(join(out, name))
    const folder = dirname(path)
    if (!folders.has(folder)) folders.set(folder, await look(folder))
    const { real, folds } = folders.get(folder)
    for (const ending of sheet ? [...formats, "sheet.png"] : formats) {
      const file = join(real, `${basename(path)}.${ending}`)
      const key = folds ? file.toLowerCase() : file
      if (files.has(key) && files.get(key) !== name) throw new Error(`The scenes "${files.get(key)}" and "${name}" would write the same file`)
      files.set(key, name)
    }
  }
}

/** Records the scenes of a config, `jobs` at a time. */
export async function record(config, { only = [], onScene, ...options } = {}) {
  const { scenes, serve: folder, url, ...settings } = config
  const set = { out: "reel", ...settings, ...options }
  const unknown = only.filter((name) => !Object.hasOwn(scenes, name))
  if (unknown.length) throw new Error(`No such scene: ${unknown.join(", ")}`)
  if (!folder && !url) throw new Error("The config needs `serve` (a built folder) or `url`")
  const jobs = set.jobs ?? 1
  if (!(Number.isInteger(jobs) && jobs > 0)) throw new Error("`jobs` takes a whole number from 1")
  await mkdir(set.out, { recursive: true })
  await apart(Object.entries(scenes).filter(([name]) => !only.length || only.includes(name)), set)
  const server = folder ? await serve(folder) : null
  let browser
  try {
    browser = await launch({ browser: set.browser, args: set.args ?? DEFAULTS.args })
    const waiting = Object.entries(scenes).filter(([name]) => !only.length || only.includes(name)).entries()
    const results = []
    let failed = false
    const work = async () => {
      for (const [index, [name, scene]] of waiting) {
        if (failed) return
        try {
          results[index] = await recordScene(browser, server?.url ?? url, name, scene, set)
          onScene?.(results[index])
        } catch (error) {
          failed = true // the others finish theirs, and take no more
          throw error
        }
      }
    }
    const ends = await Promise.allSettled(Array.from({ length: jobs }, work))
    for (const { status, reason } of ends) if (status === "rejected") throw reason
    return results
  } finally {
    await browser?.close()
    server?.close()
  }
}
