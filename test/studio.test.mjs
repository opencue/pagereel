import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { after, before, test } from "node:test"
import { record } from "../src/index.mjs"
import { init } from "../src/init.mjs"

let folder
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "pagereel-studio-"))
  await mkdir(join(folder, "site"))
  await writeFile(join(folder, "site", "index.html"), `<body style="margin:0;background:#fff"><a href="next.html" style="position:absolute;left:10px;top:10px;width:20px;height:20px;background:#00f"></a><div id="red" style="position:absolute;left:260px;top:160px;width:40px;height:20px;background:#f00"></div>`)
  await writeFile(join(folder, "site", "next.html"), `<body style="background:#fff">`)
})
after(() => rm(folder, { recursive: true, force: true }))

const settings = () => ({ serve: join(folder, "site"), out: join(folder, "out"), width: 320, height: 200, scale: 2, fps: 25, formats: ["mp4"], cursor: false })
const size = (name) => execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=width,height,nb_read_frames", "-of", "csv=p=0", join(folder, "out", name)]).toString().trim().replace(/,$/, "") // some versions end with a comma
const pixel = (name, x, y) => [...execFileSync("ffmpeg", ["-v", "error", "-i", join(folder, "out", name), "-vf", `crop=2:2:${x}:${y}`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]).subarray(-3)]
const red = ([r, g, b]) => r > 180 && g < 90 && b < 90

test("the camera brings a corner to fill the picture, and goes back", async () => {
  const run = async ({ zoom }) => zoom("#red", { level: 5, duration: 400 })
  const back = async (stage) => (await run(stage), await stage.zoomOut(400))
  const [there, again] = await record({ ...settings(), scenes: { there: { run }, again: { run: back } } })
  assert.deepEqual([size("there.mp4"), there.frames], [`640,400,${there.frames}`, 10])
  assert.equal(size("again.mp4"), `640,400,${again.frames}`)
  // 5x shows 64x40 px, kept inside the page: x 248..312, y 150..190.
  assert.ok(red(pixel("there.mp4", 320, 200)), `${pixel("there.mp4", 320, 200)}`)
  assert.ok(!red(pixel("again.mp4", 320, 200)))
  assert.ok(red(pixel("again.mp4", 560, 340)))
})

test("zooming is the same at one device pixel, unseen by the page, and clicks land", async () => {
  let page1
  const run = async ({ page, zoom, click }) => {
    await page.evaluate(() => {
      window.resized = 0
      addEventListener("resize", () => resized++)
      document.querySelector("#red").onclick = () => { window.hit = true }
    })
    await zoom("#red", { level: 2.3, duration: 200 })
    await click("#red")
    page1 = await page.evaluate(() => [resized, window.hit, innerWidth, devicePixelRatio])
  }
  const [result] = await record({ ...settings(), scale: 1, scenes: { one: { run } } })
  assert.deepEqual(page1, [0, true, 320, 1])
  assert.equal(size("one.mp4"), `320,200,${result.frames}`)
  // 2.3x shows 139x87 px, kept inside the page: from 180.9, 113; the middle of the square is at 228, 131.
  assert.ok(red(pixel("one.mp4", 228, 130)), `${pixel("one.mp4", 228, 130)}`)
  assert.ok(!red(pixel("one.mp4", 160, 130)))
})

test("every frame is as sharp as `scale` says, and a zoom finds its place on a scrolled page", async () => {
  await writeFile(join(folder, "site", "tall.html"), `<body style="margin:0;height:1500px;background:repeating-linear-gradient(90deg,#000 0 .5px,#fff .5px 1px)"><div id="red" style="position:absolute;left:260px;top:700px;width:40px;height:20px;background:#f00">`)
  for (const scale of [1, 2]) {
    let first
    const run = async ({ wait, scroll, zoom }) => {
      await wait(80)
      await scroll(600, 200)
      await zoom("#red", { level: 4, duration: 200 })
      await scroll(20, 80)
    }
    const name = `tall${scale}`
    const [{ frames }] = await record({ ...settings(), scale, scenes: { [name]: { path: "tall.html", run } } })
    assert.equal(size(`${name}.mp4`), `${320 * scale},${200 * scale},${frames}`)
    // 4x shows 80x50 px. The square was in the middle, then the page moved up by 20: 80 px on the picture.
    assert.ok(red(pixel(`${name}.mp4`, 160 * scale, 20 * scale)), `${pixel(`${name}.mp4`, 160 * scale, 20 * scale)}`)
    assert.ok(!red(pixel(`${name}.mp4`, 160 * scale, 100 * scale)))
    if (scale === 2) {
      first = execFileSync("ffmpeg", ["-v", "error", "-i", join(folder, "out", `${name}.mp4`), "-frames:v", "1", "-vf", "crop=8:2:100:100", "-pix_fmt", "gray", "-f", "rawvideo", "-"])
      assert.ok(Math.max(...first) - Math.min(...first) > 120, `half-pixel stripes: ${[...first]}`)
    }
  }
})

test("a viewport that the scene sets itself is kept", async () => {
  const phone = { prepare: ({ page }) => page.setViewportSize({ width: 200, height: 300 }), length: 80 }
  await record({ ...settings(), outputWidth: 400, scenes: { phone } })
  assert.equal(size("phone.mp4"), "400,600,2")
  // The caption is in the middle of the page as it is now, not of the one in the settings.
  const said = { ...phone, length: undefined, run: async ({ caption, wait }) => (await caption("Hello there"), wait(400)) }
  await record({ ...settings(), outputWidth: 400, scenes: { said } })
  const row = execFileSync("ffmpeg", ["-v", "error", "-i", join(folder, "out", "said.mp4"), "-vf", "crop=400:2:0:546", "-pix_fmt", "gray", "-f", "rawvideo", "-"]).subarray(-400) // of the last frame
  const dark = [...row.keys()].filter((x) => row[x] < 110)
  assert.ok(dark.length > 60 && Math.abs((dark[0] + dark.at(-1)) / 2 - 200) < 8, `${dark[0]}..${dark.at(-1)}`)
  await assert.rejects(record({ ...settings(), scenes: { phone: { ...phone, run: ({ zoom }) => zoom([50, 50]) } } }), /instead of page.setViewportSize/)
})

test("a frame waits for the picture in its background, and says when there is none", async (t) => {
  const server = createServer((request, response) => {
    if (request.url !== "/slow.svg") return response.writeHead(404).end()
    setTimeout(() => response.writeHead(200, { "content-type": "image/svg+xml" }).end(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="#f00"/></svg>`), 700)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => server.close())
  const at = `http://127.0.0.1:${server.address().port}`
  const scene = (name) => record({ ...settings(), frame: { padding: 40, background: `url(${at}/${name})` }, scenes: { pictured: { length: 80 } } })
  await scene("slow.svg")
  assert.ok(red(pixel("pictured.mp4", 10, 10)), `${pixel("pictured.mp4", 10, 10)}`)
  await assert.rejects(scene("none.svg"), /background picture did not load/)
  // Also one of the recorded site itself.
  await writeFile(join(folder, "site", "own.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="#f00"/></svg>`)
  const own = (url) => record({ ...settings(), frame: { padding: 40, background: `url(${url}) center/cover` }, scenes: { own: { length: 80 } } })
  for (const url of ["/own.svg", "own.svg"]) {
    await own(url)
    assert.ok(red(pixel("own.mp4", 10, 10)), `${url}: ${pixel("own.mp4", 10, 10)}`)
  }
  await assert.rejects(own("/missing.svg"), /background picture did not load/)
})

test("without a pointer, following leaves the zoom where it is", async () => {
  const run = async ({ follow, zoom, wait }) => {
    follow(true)
    await zoom("#red", { level: 5, duration: 200 })
    await wait(800)
  }
  await record({ ...settings(), scenes: { still: { run } } })
  assert.ok(red(pixel("still.mp4", 320, 200)), `${pixel("still.mp4", 320, 200)}`)
})

test("a zoom to something out of view says so", async () => {
  await writeFile(join(folder, "site", "below.html"), `<body style="margin:0;height:1500px"><div id="low" style="margin-top:900px">Low</div>`)
  const scene = (run) => ({ ...settings(), scenes: { below: { path: "below.html", run } } })
  await assert.rejects(record(scene(({ zoom }) => zoom("#low"))), /Cannot zoom to #low.*scroll\(\) first/)
  await assert.rejects(record(scene(async ({ scroll, zoom }) => (await scroll(1200, 80), await zoom("#low")))), /Cannot zoom to #low/)
  await record(scene(async ({ scroll, zoom }) => (await scroll(800, 80), await zoom("#low", { duration: 80 }))))
})

test("the config that `init` writes records a page without any form", async () => {
  const start = await mkdtemp(join(tmpdir(), "pagereel-start-"))
  await mkdir(join(start, "dist"))
  await writeFile(join(start, "dist", "index.html"), "<h1>Only words</h1>")
  await init(start)
  const { default: config } = await import(pathToFileURL(join(start, "reel.config.mjs")).href)
  const [result] = await record({ ...config, serve: join(start, "dist"), out: join(start, "docs"), fps: 10, formats: ["mp4"] })
  assert.ok(result.frames > 20)
  await rm(start, { recursive: true, force: true })
})

test("a frame goes around the picture, also while zoomed in", async () => {
  const [result] = await record({ ...settings(), scenes: { framed: { frame: { padding: 40, background: "#0f0", shadow: false, bar: "a <b> title" }, run: ({ zoom }) => zoom("#red", { level: 5, duration: 200 }) } } })
  const [width, height, frames] = size("framed.mp4").split(",").map(Number)
  assert.equal(width, 320 * 2 + 40 * 2 * 2)
  assert.ok(height > 200 * 2 + 40 * 2 * 2)
  assert.equal(frames, result.frames)
  const corner = pixel("framed.mp4", 4, 4)
  assert.ok(corner[1] > 180 && corner[0] < 90, `${corner}`)
  assert.ok(red(pixel("framed.mp4", width / 2, height - 80 - 200)))
})

test("captions stay through a link, and pressed keys show", async () => {
  let there
  const run = async ({ page, caption, click, press, wait }) => {
    await caption("Still <b>here</b>")
    await press("Control+K")
    await click("a")
    await wait(200)
    there = await page.evaluate(() => [location.pathname, JSON.stringify(window.__reelOverlay.state())])
  }
  let later
  const jump = async ({ page, caption, press, wait }) => {
    await caption("First")
    await page.goto(new URL("next.html", page.url()).href)
    await caption("Second")
    await press("Enter")
    await page.goto(new URL("index.html", page.url()).href)
    await press("Escape")
    const shown = await page.evaluate(() => window.__reelOverlay.state())
    await page.goto(new URL("next.html", page.url()).href)
    await wait(1300)
    later = [shown, await page.evaluate(() => window.__reelOverlay.state())]
  }
  await record({ ...settings(), keys: true, scenes: { jump: { run: jump } } })
  assert.deepEqual([later[0].text, later[0].keys], ["Second", ["Escape"]])
  assert.deepEqual([later[1].text, later[1].keys], ["Second", null])
  const [result] = await record({ ...settings(), keys: true, scenes: { words: { run } } })
  assert.equal(there[0], "/next.html")
  assert.match(there[1], /Still <b>here<\/b>/)
  assert.deepEqual(result.errors, [])
})

test("several at once come back in order, and a failure stops the rest", async () => {
  const done = []
  const scenes = Object.fromEntries([600, 80, 80, 80].map((length, i) => [`s${i}`, { length }]))
  const results = await record({ ...settings(), scenes, jobs: 2 }, { onScene: ({ name }) => done.push(name) })
  assert.deepEqual(results.map(({ name }) => name), ["s0", "s1", "s2", "s3"])
  assert.notEqual(done[0], "s0")
  const bad = { bad: { path: "nope.html", length: 80 }, ...scenes }
  const after = []
  await assert.rejects(record({ ...settings(), scenes: bad }, { onScene: ({ name }) => after.push(name) }), /bad: .*404/)
  assert.deepEqual(after, [])
  const [only] = await record({ ...settings(), scenes: { demo: { length: 40 }, Demo: {} } }, { only: ["demo"] })
  assert.equal(only.frames, 1)
  const [webp, gif] = await record({ ...settings(), scenes: { demo: { length: 40 }, "./demo": { length: 40, formats: ["gif"] } } })
  assert.notEqual(webp.files[0], gif.files[0])
  await symlink(join(folder, "out"), join(folder, "link"))
  await assert.rejects(record({ ...settings(), scenes: { demo: {}, "../link/demo": {} } }), /same file/)
  for (const other of ["./demo", "/demo"]) await assert.rejects(record({ ...settings(), scenes: { demo: {}, [other]: {} } }), /same file/)
  await assert.rejects(record({ ...settings(), scenes, jobs: 0 }), /whole number/)
})
