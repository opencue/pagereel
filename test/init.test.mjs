import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, writeFile, readFile, access, readdir, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { pathToFileURL } from "node:url"
import { init } from "../src/init.mjs"

const configPath = (folder) => join(folder, "reel.config.mjs")
const workflowPath = (folder) => join(folder, ".github/workflows/reel.yml")

describe("init", async () => {
  it("writes both starter files and returns their paths", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pagereel-init-"))
    const created = await init(folder)
    assert.deepStrictEqual(created.sort(), [configPath(folder), workflowPath(folder)].sort())
    await access(configPath(folder))
    await access(workflowPath(folder))
  })

  it("config can be imported and has the demo scene", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pagereel-init-"))
    await init(folder)
    const { default: config } = await import(pathToFileURL(configPath(folder)).href)
    assert.strictEqual(config.serve, "dist")
    assert.strictEqual(config.out, "docs")
    assert.deepStrictEqual([config.width, config.height, config.outputWidth], [720, 324, 1080])
    const scene = config.scenes.demo
    assert.ok(scene)
    assert.deepStrictEqual(scene.start, [360, 290])
    assert.strictEqual(typeof scene.run, "function")
  })

  it("workflow contains the literal ${{ ... }} expressions", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pagereel-init-"))
    await init(folder)
    const yml = await readFile(workflowPath(folder), "utf8")
    assert.match(yml, /^name: pagereel$/m)
    assert.match(yml, /^on:\n  workflow_dispatch:$/m)
    assert.match(yml, /permissions:\n  contents: read/m)
    assert.match(yml, /\$\{\{ steps\.list\.outputs\.names \}\}/)
    assert.match(yml, /\$\{\{ fromJSON\(needs\.scenes\.outputs\.names\) \}\}/)
    assert.match(yml, /\$\{\{ matrix\.scene \}\}/)
  })

  it("keeps an existing file, throws naming it, writes nothing else", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pagereel-init-"))
    await writeFile(configPath(folder), "existing\n")
    await assert.rejects(
      () => init(folder),
      (err) => err instanceof Error && /reel\.config\.mjs$/.test(err.message)
    )
    assert.strictEqual(await readFile(configPath(folder), "utf8"), "existing\n")
    await assert.rejects(() => access(workflowPath(folder)), (err) => err.code === "ENOENT")
    assert.deepStrictEqual(await readdir(folder), ["reel.config.mjs"])
  })

  it("existing workflow file is kept and nothing else is written", async () => {
    const folder = await mkdtemp(join(tmpdir(), "pagereel-init-"))
    await mkdir(join(folder, ".github", "workflows"), { recursive: true })
    await writeFile(workflowPath(folder), "existing\n")
    await assert.rejects(
      () => init(folder),
      (err) => err instanceof Error && /reel\.yml$/.test(err.message)
    )
    assert.strictEqual(await readFile(workflowPath(folder), "utf8"), "existing\n")
    await assert.rejects(() => access(configPath(folder)), (err) => err.code === "ENOENT")
  })
})
