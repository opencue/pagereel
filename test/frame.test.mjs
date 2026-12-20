import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { encoder } from "../src/encode.mjs"
import { frameLayout } from "../src/frame.mjs"

test("layout scales the bar and padding and keeps odd recordings inside even bounds", () => {
  const size = { width: 101, height: 55, scale: 2 }
  assert.deepEqual(frameLayout(size), { x: 96, y: 96, width: 394, height: 302 })
  const frame = { padding: 3, bar: "Demo" }
  assert.deepEqual(frameLayout({ ...size, frame, scale: 1 }), { x: 4, y: 40, width: 110, height: 100 })
  assert.deepEqual(frameLayout({ ...size, frame }), { x: 6, y: 78, width: 214, height: 194 })
  for (const [key, value] of Object.entries({ width: 0, height: Infinity, scale: -1, padding: -2, radius: NaN })) {
    assert.throws(() => frameLayout({ ...size, [key]: value, frame: { [key]: value } }), new RegExp(key))
  }
})

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", ...args])
const jpeg = (color) => ffmpeg("-f", "lavfi", "-i", `color=${color}:s=64x64`, "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-")

function checkColor(data, offset, channel) {
  const rgb = [...data.subarray(offset, offset + 3)]
  assert.ok(rgb[channel] > 180 && rgb.every((v, i) => i === channel || v < 70), `channel ${channel} expected in ${rgb}`)
}

// Older ffmpeg versions can only decode the individual WebP images.
function webpFrames(data) {
  const frames = []
  let pos = 12
  while (pos < data.length) {
    const size = data.readUInt32LE(pos + 4)
    if (data.toString("ascii", pos, pos + 4) === "ANMF") {
      const header = Buffer.from("RIFF    WEBP")
      header.writeUInt32LE(size - 12, 4)
      frames.push(Buffer.concat([header, data.subarray(pos + 24, pos + 8 + size)]))
    }
    pos += 8 + size + size % 2
  }
  return frames.length ? frames : [data]
}

for (const framed of [false, true]) {
  for (const count of [1, 3]) {
    test(`${framed ? "framed" : "plain"} encoder keeps ${count} input frame(s) through publishing`, async (t) => {
      const folder = await mkdtemp(join(tmpdir(), "pagereel-frame-"))
      t.after(() => rm(folder, { recursive: true, force: true }))
      const file = join(folder, "demo")
      const formats = ["webp", "gif", "mp4"]
      let frame
      if (framed) {
        frame = { back: join(folder, "back.png"), mask: join(folder, "mask.png"), x: 16, y: 16, width: 96, height: 96 }
        ffmpeg("-f", "lavfi", "-i", "color=blue:s=96x96", "-frames:v", "1", frame.back)
        ffmpeg("-f", "lavfi", "-i", "color=black:s=64x64,drawbox=12:12:40:40:white:fill", "-frames:v", "1", frame.mask)
      }
      const video = encoder({ file, formats, frame, fps: framed ? 50 : 25, width: 72, quality: 90, sheet: true })
      t.after(() => video.abort())
      const red = jpeg("red")
      const green = jpeg("lime")
      for (const image of count === 1 ? [green] : [red, jpeg("yellow"), green]) await video.write(image)
      await video.finish()
      await video.publish()

      for (const format of formats) {
        const path = `${file}.${format}`
        const raw = ["-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
        let pixels
        if (format === "webp") {
          const frames = webpFrames(await readFile(path))
          assert.equal(frames.length, count)
          pixels = Buffer.concat(frames.map((input) => execFileSync("ffmpeg", ["-v", "error", "-i", "-", ...raw], { input })))
        } else {
          const n = execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", path])
          const kept = format === "gif" && framed ? Math.ceil(count / 2) : count
          assert.equal(Number(n), kept, format)
          pixels = ffmpeg("-i", path, "-vsync", "0", ...raw)
        }
        const bytes = 72 * 72 * 3
        if (format !== "gif" && !(framed && format === "webp")) assert.equal(pixels.length, bytes * count, format)
        if (framed && format === "webp") continue // keeps only what changed in each frame
        const last = pixels.length - bytes
        checkColor(pixels, last, framed ? 2 : 1)
        if (framed) checkColor(pixels, last + (16 * 72 + 16) * 3, 2)
        checkColor(pixels, last + (36 * 72 + 36) * 3, 1)
      }
      const tile = ffmpeg("-i", `${file}.sheet.png`, "-vf", "crop=360:360:0:0", "-pix_fmt", "rgb24", "-f", "rawvideo", "-")
      checkColor(tile, 0, framed ? 2 : 1)
      checkColor(tile, (180 * 360 + 180) * 3, 1) // within one slot of the sheet, the last frame stays
    })
  }
}

test("a sheet that is full does not end a longer recording", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "pagereel-long-"))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const frame = { back: join(folder, "back.png"), mask: join(folder, "mask.png"), x: 16, y: 16, width: 96, height: 96 }
  ffmpeg("-f", "lavfi", "-i", "color=blue:s=96x96", "-frames:v", "1", frame.back)
  ffmpeg("-f", "lavfi", "-i", "color=white:s=64x64", "-frames:v", "1", frame.mask)
  const [red, green] = [jpeg("red"), jpeg("lime")]
  for (const framed of [false, true]) {
    const file = join(folder, `long-${framed}`)
    const video = encoder({ file, formats: ["webp", "mp4"], frame: framed ? frame : undefined, fps: 50, width: 64, quality: 80, sheet: true })
    t.after(() => video.abort())
    for (let i = 0; i < 1200; i++) await video.write(i % 2 ? red : green)
    await video.finish()
    const name = join(folder, `.${process.pid}.long-${framed}.mp4`)
    assert.equal(Number.parseInt(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", name])), 1200)
  }
})
