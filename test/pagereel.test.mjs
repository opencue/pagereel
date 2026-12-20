import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { record } from "../src/index.mjs"
import { serve } from "../src/serve.mjs"

let folder
const PAGE = `<!doctype html><style>
  @keyframes go{to{margin-left:100px}}
  #css{width:10px;height:10px;animation:go 1s linear forwards}
  #target{position:absolute;left:200px;top:100px;width:80px;height:40px}
</style><div id="css"></div><button id="target">Go</button><input style="position:absolute;top:160px;left:10px">
<script>
  window.log = { ticks: 0, frames: 0, ended: 0, clicks: [], moves: 0 }
  setInterval(() => log.ticks++, 100)
  requestAnimationFrame(function f() { log.frames++; requestAnimationFrame(f) })
  addEventListener("animationend", () => log.ended++)
  addEventListener("mousemove", (e) => { log.moves++; log.stamp = e.timeStamp === performance.now() })
  target.addEventListener("click", (e) => log.clicks.push([e.clientX, e.clientY]))
</script>`
const settings = () => ({ serve: join(folder, "site"), out: join(folder, "out"), width: 320, height: 200, scale: 1, fps: 25 })
const probe = (file) => execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=width,height,nb_read_frames", "-of", "csv=p=0", file], { encoding: "utf8" }).trim().replace(/,$/, "")

before(async () => {
  folder = await mkdtemp(join(tmpdir(), "pagereel-"))
  await mkdir(join(folder, "site"))
  await writeFile(join(folder, "site", "index.html"), PAGE)
  await writeFile(join(folder, "secret.txt"), "secret")
  await symlink(join(folder, "secret.txt"), join(folder, "site", "link.txt"))
})
after(() => rm(folder, { recursive: true, force: true }))

test("timers, frames and CSS move together, by exactly the recorded time", async () => {
  let begin, middle, end
  const read = (page) => page.evaluate(() => ({ ...log, now: performance.now(), date: Date.now(), made: +new Date(), left: parseFloat(getComputedStyle(css).marginLeft) }))
  const [result] = await record({
    ...settings(),
    formats: ["mp4", "gif", "webp"],
    sheet: true,
    scenes: {
      a: {
        run: async ({ page, wait }) => {
          begin = await read(page)
          await wait(400)
          middle = await read(page)
          await wait(600)
          end = await read(page)
        },
      },
    },
  })
  assert.equal(Math.round(middle.now - begin.now), 400)
  assert.equal(Math.round(middle.date - begin.date), 400)
  assert.equal(middle.made, middle.date)
  assert.equal(middle.ticks - begin.ticks, 4)
  assert.equal(middle.frames - begin.frames, 10)
  assert.ok(Math.abs(middle.left - begin.left - 40) < 0.5, `moved ${middle.left - begin.left}`)
  assert.equal(end.left, 100)
  assert.equal(end.ended, 1)
  assert.equal(result.frames, 25)
  assert.deepEqual(result.errors, [])
  assert.equal(probe(join(folder, "out", "a.mp4")), "320,200,25")
  assert.equal(probe(join(folder, "out", "a.gif")), "320,200,25")
})

test("the pointer is real: it lands, presses, types and comes back", async () => {
  let log, value, at
  const [result] = await record({
    ...settings(),
    formats: ["mp4"],
    scenes: {
      b: {
        start: [20, 20],
        length: 3000,
        run: async ({ page, click, type }) => {
          await click("#target")
          await click("input")
          await type("hi", { delay: 40 })
          log = await page.evaluate(() => window.log)
          value = await page.locator("input").inputValue()
          await page.evaluate(() => addEventListener("mousemove", (e) => { window.at = [e.clientX, e.clientY] }))
        },
        onFrame: async ({ page }) => { at = await page.evaluate(() => window.at) },
      },
    },
  })
  assert.deepEqual(log.clicks, [[240, 120]])
  assert.ok(log.moves > 10)
  assert.equal(log.stamp, true)
  assert.equal(value, "hi")
  assert.deepEqual(at, [20, 20])
  assert.equal(result.frames, 75)
})

test("mistakes are named", async () => {
  await assert.rejects(record({ ...settings(), scenes: {} }, { only: ["x"] }), /No such scene: x/)
  await assert.rejects(record({ scenes: {} }), /serve/)
  await assert.rejects(record({ ...settings(), scenes: { c: { run: ({ click }) => click("#nope") } } }), /^Error: c: /)
  await assert.rejects(record({ ...settings(), formats: ["avi"], scenes: { c: { length: 100 } } }), /Unknown format "avi"/)
})

test("the server stays inside its folder", async () => {
  const server = await serve(join(folder, "site"))
  try {
    assert.equal((await fetch(server.url)).status, 200)
    assert.equal((await fetch(`${server.url}link.txt`)).status, 404)
    assert.equal((await fetch(`${server.url}%2e%2e%2fsecret.txt`)).status, 404)
  } finally {
    server.close()
  }
})

test("callbacks run in the browser's order", async () => {
  let log
  const scene = {
    run: async ({ page, wait }) => {
      await page.evaluate(() => {
        window.order = []
        const second = setTimeout(() => order.push("cancelled timer ran"), 10)
        setTimeout(() => Promise.resolve().then(() => Promise.resolve()).then(() => { clearTimeout(second); order.push("promise") }), 5)
        setTimeout(() => {
          const box = document.createElement("b")
          document.body.append(box)
          window.late = box.animate([{ opacity: 0 }, { opacity: 1 }], 20)
        }, 38)
        let other = 0
        requestAnimationFrame(() => { order.push("frame"); cancelAnimationFrame(other) })
        other = requestAnimationFrame(() => order.push("cancelled frame ran"))
      })
      await wait(40)
      log = await page.evaluate(() => ({ order, late: late.currentTime, state: late.playState }))
    },
  }
  await record({ ...settings(), formats: ["mp4"], scenes: { d: scene } })
  assert.deepEqual(log.order, ["promise", "frame"])
  assert.equal(Math.round(log.late), 2)
  assert.notEqual(log.state, "finished")
})

test("frames inside the page keep their own time", async () => {
  await writeFile(join(folder, "site", "outer.html"), '<iframe src="./"></iframe>')
  let now
  await record({ ...settings(), formats: ["mp4"], scenes: { e: { path: "outer.html", length: 400, onFrame: async ({ page }) => { now = await page.frames()[1].evaluate(() => [typeof window.__reel, log.frames]) } } } })
  assert.equal(now[0], "undefined")
  assert.ok(now[1] > 0)
})

test("lengths are exact, and a scene may end with an input", async () => {
  const scenes = { f: { length: 1000, run: ({ wait }) => wait(980) }, g: { run: ({ press }) => press("Tab") } }
  const [f, g] = await record({ ...settings(), fps: 60, formats: ["mp4"], scenes })
  assert.equal(f.frames, 60)
  assert.equal(g.frames, 1)
})

test("a page that is missing, or never ready, stops the recording", async () => {
  const run = (scene) => record({ ...settings(), scenes: { h: scene } })
  await assert.rejects(run({ path: "nope.html", length: 100 }), /nope\.html answered 404/)
  await assert.rejects(record({ ...settings(), ignoreErrors: true, scenes: { h: { path: "nope.html", length: 100 } } }), /nope\.html answered 404/)
  await assert.rejects(run({ ready: "new Promise(() => {})", length: 100 }), /not with a promise/)
})

test("a sheet of a single frame", async () => {
  await record({ ...settings(), formats: ["mp4"], sheet: true, scenes: { one: { length: 40 } } })
  assert.match(probe(join(folder, "out", "one.sheet.png")), /^1440,/)
})

test("a GIF keeps the last frame", async () => {
  const scenes = { last: { run: async ({ wait, press }) => (await wait(980), press("Tab")), onFrame: ({ page, time }) => time > 970 && page.evaluate(() => { document.body.style.background = "#f00" }) } }
  await record({ ...settings(), fps: 50, formats: ["gif"], cursor: false, scenes })
  const pixels = execFileSync("ffmpeg", ["-v", "error", "-i", join(folder, "out", "last.gif"), "-vf", "crop=1:1:300:190", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
  const [red, green] = pixels.subarray(-3)
  assert.ok(red > 200 && green < 60, `last pixel: ${red} ${green}`)
})

test("a failed run leaves the earlier file and nothing else", async () => {
  const path = join(folder, "out", "keep.mp4")
  await record({ ...settings(), formats: ["mp4"], scenes: { keep: { length: 200 } } })
  const before = await readFile(path)
  await assert.rejects(record({ ...settings(), formats: ["mp4"], scenes: { keep: { run: async ({ wait }) => { await wait(200); throw new Error("no") } } } }), /keep: no/)
  assert.deepEqual(await readFile(path), before)
  const broken = { keep: { length: 200, prepare: ({ page }) => page.evaluate(() => void setTimeout(() => { throw new Error("broken page") }, 500)) } }
  await assert.rejects(record({ ...settings(), formats: ["mp4"], scenes: broken }), /keep: the page reported an error: broken page/)
  assert.deepEqual(await readFile(path), before)
  assert.deepEqual((await readdir(join(folder, "out"))).filter((name) => name.startsWith(".")), [])
})

test("a scene may move and type at once, and follow a link", { timeout: 60000 }, async () => {
  await writeFile(join(folder, "site", "link.html"), '<a href="./" style="position:absolute;left:20px;top:20px">Next</a>')
  let there
  const run = async ({ page, click, move, wait }) => {
    await Promise.all([move([100, 100], 200), wait(200)])
    await click("a")
    await wait(400)
    await move([150, 90], 200)
    there = await page.evaluate(() => [location.pathname, Boolean(window.__reelCursor)])
  }
  const [result] = await record({ ...settings(), formats: ["mp4"], scenes: { i: { path: "link.html", run } } })
  assert.deepEqual(there, ["/", true])
  await writeFile(join(folder, "site", "dead.html"), '<a href="gone.html" style="position:absolute;left:20px;top:20px">Next</a>')
  const dead = { path: "dead.html", run: ({ click }) => click("a") }
  await assert.rejects(record({ ...settings(), formats: ["mp4"], scenes: { dead } }), /gone\.html answered 404/)
  const server = createServer((request, response) => setTimeout(() => {
    if (request.url === "/late.js") return response.end("addEventListener('load', () => requestAnimationFrame(() => { document.body.style.background = '#f00' }))")
    const status = { "/old": 302, "/red": 200, "/broken": 200 }[request.url] ?? 404
    response.writeHead(status, { location: "/new", "content-type": "text/html" })
    response.end(request.url === "/broken" ? "<script>throw new Error('broken start')</script>" : "<body style='background:#f00'>")
  }, 300))
  await new Promise((done) => server.listen(0, "127.0.0.1", done))
  const origin = `http://127.0.0.1:${server.address().port}`
  const leave = (href) => record({ ...settings(), formats: ["mp4"], scenes: { dead: { path: "dead.html", prepare: ({ page }) => page.evaluate((to) => { document.querySelector("a").href = to }, href), run: ({ click }) => click("a") } } })
  await assert.rejects(leave(`${origin}/old`), /\/new answered 404/)
  await writeFile(join(folder, "site", "deferred.html"), `<script defer src="${origin}/late.js"></script><body>`)
  for (const href of [`${origin}/red`, "deferred.html"]) {
    await leave(href)
    const pixels = execFileSync("ffmpeg", ["-v", "error", "-i", join(folder, "out", "dead.mp4"), "-vf", "crop=2:2:300:180", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])
    assert.ok(pixels.at(-3) > 200 && pixels.at(-2) < 60, `last pixel of ${href}: ${pixels.subarray(-3)}`)
  }
  for (const href of ["./", "deferred.html", `${origin}/red`]) {
    let steps
    await record({ ...settings(), formats: ["mp4"], scenes: { dead: { path: "dead.html", prepare: ({ page }) => page.evaluate((to) => { document.querySelector("a").href = to }, href), run: async ({ page, click }) => { await click("a"); steps = await page.evaluate(() => window.__reel.steps) } } } })
    assert.equal(steps, 1, href)
  }
  await assert.rejects(leave(`${origin}/broken`), /reported an error: broken start/)
  server.closeAllConnections()
  await new Promise((done) => server.close(done))
  await assert.rejects(leave(origin), /ERR_CONNECTION_REFUSED|context|navigat/)
  assert.deepEqual(result.errors, [])
})
