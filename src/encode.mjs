import { spawn } from "node:child_process"
import { once } from "node:events"
import { access, rename, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"

let count = 0

/** Frames go straight into ffmpeg. The files take their names once all went well: a failed run keeps the old ones. */
export function encoder({ file, fps, width, formats, quality, sheet, frame }) {
  const parts = new Map()
  const own = `${process.pid}-${count++}`
  const part = (path) => {
    const temporary = join(dirname(path), `.${own}.${basename(path)}`)
    parts.set(temporary, path)
    return temporary
  }
  const scale = `scale=${width}:-2:flags=lanczos`
  const palette = "split[a][b];[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"
  const gif = `fps=25:round=down:eof_action=pass,${scale},${palette}` // the fastest even rate every viewer keeps
  // One sheet, without `-frames:v 1`: older ffmpeg ends the whole recording once that output is done.
  const tiles = "fps=5:round=down:eof_action=pass,select='lt(n,40)',scale=360:-2,tile=4x10"
  const inputs = ["-f", "image2pipe", "-c:v", "mjpeg", "-framerate", `${fps}`, "-i", "-"]
  if (frame) {
    const branches = formats.map((format) => (format === "gif" ? gif : scale))
    if (sheet) branches.push(tiles)
    const labels = branches.map((_, i) => `[in${i}]`)
    // The recording comes first in every filter: it sets the timing, the two still images just repeat.
    inputs.push("-i", frame.back, "-i", frame.mask, "-filter_complex", [
      "[0:v]format=rgba[raw]",
      `[raw][2:v]alphamerge,pad=${frame.width}:${frame.height}:${frame.x}:${frame.y}:color=black@0,split[under][page]`,
      "[under][1:v]overlay=format=rgb[back]",
      `[back][page]overlay=format=rgb,split=${branches.length}${labels.join("")}`,
      ...branches.map((filter, i) => `${labels[i]}${filter}[out${i}]`),
    ].join(";"))
  }
  const map = (i, filter) => frame ? ["-map", `[out${i}]`] : ["-map", "0:v", "-vf", filter]
  const outputs = formats.flatMap((format, i) => {
    const codec = {
      webp: ["-c:v", "libwebp_anim", "-quality", `${quality}`, "-compression_level", "4", "-loop", "0"],
      gif: ["-loop", "0"],
      mp4: ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "slow", "-movflags", "+faststart"],
    }[format]
    if (!codec) throw new Error(`Unknown format "${format}": use webp, gif or mp4`)
    const source = format === "gif" && !frame
      ? ["-filter_complex", `[0:v]${gif}[gif]`, "-map", "[gif]"]
      : map(i, scale)
    return [...source, ...codec, part(`${file}.${format}`)]
  })
  if (sheet) outputs.push(...map(formats.length, tiles), "-update", "1", part(`${file}.sheet.png`))

  const ffmpeg = spawn("ffmpeg", ["-v", "error", "-y", ...inputs, ...outputs], { stdio: ["pipe", "ignore", "pipe"] })
  let complaint = ""
  ffmpeg.stderr.on("data", (text) => { complaint += text })
  ffmpeg.stdin.on("error", () => {}) // reported through the exit code
  const ended = new Promise((done, fail) => {
    ffmpeg.on("error", (error) => fail(error.code === "ENOENT" ? new Error("ffmpeg is not installed") : error))
    ffmpeg.on("close", (code, signal) => (code === 0 ? done() : fail(new Error(`ffmpeg: ${complaint.trim() || (signal ? `stopped by ${signal}` : `exit code ${code}`)}`))))
  })
  ended.catch(() => {}) // also awaited below
  return {
    write: async (frame) => {
      if (!ffmpeg.stdin.write(frame)) {
        // When ffmpeg is gone, its own words say more than "write EPIPE".
        await Promise.race([once(ffmpeg.stdin, "drain").catch(() => ended), ended])
        if (ffmpeg.exitCode !== null) throw new Error("ffmpeg stopped before the end")
      }
    },
    finish: async () => {
      ffmpeg.stdin.end()
      await ended
      for (const temporary of parts.keys()) await access(temporary)
    },
    /** Gives the files their names, all of them or none. */
    publish: async () => {
      for (const [temporary, path] of parts) await rename(temporary, path)
    },
    abort: async () => {
      ffmpeg.kill("SIGKILL")
      await ended.catch(() => {})
      for (const temporary of parts.keys()) await rm(temporary, { force: true })
    },
  }
}
