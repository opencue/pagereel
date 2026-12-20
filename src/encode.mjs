import { spawn } from "node:child_process"
import { once } from "node:events"

/** Frames go straight into ffmpeg; nothing is kept on disk in between. */
export function encoder({ file, fps, width, formats, quality, sheet }) {
  const outputs = formats.flatMap((format) => {
    const scale = `scale=${width}:-2:flags=lanczos`
    const codec = {
      webp: ["-map", "0:v", "-vf", scale, "-c:v", "libwebp_anim", "-quality", `${quality}`, "-compression_level", "4", "-loop", "0"],
      // GIF counts in hundredths of a second: 25 fps is the fastest even rate every viewer keeps.
      gif: ["-filter_complex", `[0:v]fps=25,${scale},split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[gif]`, "-map", "[gif]", "-loop", "0"],
      mp4: ["-map", "0:v", "-vf", scale, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-preset", "slow", "-movflags", "+faststart"],
    }[format]
    if (!codec) throw new Error(`Unknown format "${format}": use webp, gif or mp4`)
    return [...codec, `${file}.${format}`]
  })
  if (sheet) outputs.push("-map", "0:v", "-vf", "fps=5,scale=360:-2,tile=4x10", "-frames:v", "1", `${file}.sheet.png`)

  const ffmpeg = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", `${fps}`, "-i", "-", ...outputs], { stdio: ["pipe", "ignore", "pipe"] })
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
      if (!ffmpeg.stdin.write(frame)) await Promise.race([once(ffmpeg.stdin, "drain"), ended])
    },
    finish: () => (ffmpeg.stdin.end(), ended),
    abort: () => ffmpeg.kill("SIGKILL"),
  }
}
