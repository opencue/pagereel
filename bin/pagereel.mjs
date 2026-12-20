#!/usr/bin/env node
import { existsSync } from "node:fs"
import { stat } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { init } from "../src/init.mjs"
import { record } from "../src/index.mjs"

const HELP = `pagereel [scene…]            record the scenes of reel.config.mjs
pagereel init                a first config and a GitHub workflow
  -c, --config <file>        another config
  -o, --out <folder>         where the files go (default: the config's, or reel/)
      --formats <list>       webp, gif, mp4 (comma separated)
      --fps <number>
      --jobs <number>        scenes recorded at the same time (default 1)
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
      jobs: { type: "string" },
      sheet: { type: "boolean" },
      list: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help) {
    console.log(HELP)
  } else if (positionals.join() === "init" && values.config === "reel.config.mjs" && !existsSync(values.config)) {
    // (With a config in place, `init` is a scene like any other.)
    for (const path of await init(process.cwd())) console.log(`created ${path}`)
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
      if (values.jobs) options.jobs = Number(values.jobs)
      const started = Date.now()
      await record(config, {
        ...options,
        onScene: ({ name, frames, seconds, files }) => {
          Promise.all(files.map(async (path) => `${path} (${Math.round((await stat(path)).size / 1024)} KB)`)).then((list) =>
            console.log(`${name}: ${seconds.toFixed(1)} s, ${frames} frames → ${list.join(", ")}`),
          )
        },
      })
      console.log(`Done in ${Math.round((Date.now() - started) / 1000)} s`)
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
