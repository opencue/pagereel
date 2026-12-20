import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises"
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
