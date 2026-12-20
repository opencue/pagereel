#!/usr/bin/env node
import { stat } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { record } from "../src/index.mjs"

const HELP = `pagereel [scene…]            record the scenes of reel.config.mjs
  -c, --config <file>        another config
  -o, --out <folder>         where the files go (default: the config's, or reel/)
      --formats <list>       webp, gif, mp4 (comma separated)
      --fps <number>
      --sheet                also a contact sheet per scene, to check a recording at a glance
      --list                 the scene names as JSON, for a CI matrix`

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c", default: "reel.config.mjs" },
      out: { type: "string", short: "o" },
      formats: { type: "string" },
      fps: { type: "string" },
      sheet: { type: "boolean" },
      list: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help) {
    console.log(HELP)
  } else {
    const file = resolve(values.config)
    const { default: config } = await import(pathToFileURL(file).href)
    if (values.list) {
      console.log(JSON.stringify(Object.keys(config.scenes)))
    } else {
      const options = { only: positionals }
      if (config.serve) config.serve = resolve(dirname(file), config.serve)
      if (values.out) options.out = resolve(values.out)
      else if (config.out) options.out = resolve(dirname(file), config.out)
      if (values.formats) options.formats = values.formats.split(",")
      if (values.sheet) options.sheet = true
      if (values.fps) {
        options.fps = Number(values.fps)
        if (!(options.fps > 0)) throw new Error("--fps takes a number")
      }
      const started = Date.now()
      let failed = false
      await record(config, {
        ...options,
        onScene: ({ name, frames, seconds, errors, files }) => {
          Promise.all(files.map(async (path) => `${path} (${Math.round((await stat(path)).size / 1024)} KB)`)).then((list) =>
            console.log(`${name}: ${seconds.toFixed(1)} s, ${frames} frames → ${list.join(", ")}`),
          )
          for (const error of errors) console.error(`${name}: page error: ${error}`)
          failed ||= errors.length > 0
        },
      })
      console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s`)
      if (failed) process.exitCode = 1
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
