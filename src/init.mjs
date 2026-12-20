import { join } from "node:path"
import { access, mkdir, writeFile } from "node:fs/promises"

const config = `// reel.config.mjs
export default {
  serve: "dist",          // a built site, or \`url: "http://localhost:5173/"\`
  out: "docs",
  width: 720, height: 324, outputWidth: 1080,
  scenes: {
    demo: {
      start: [360, 290],
      run: async ({ move, zoom, wait, zoomOut }) => {
        await move([240, 120])
        await zoom([240, 120], { level: 1.6 })
        await wait(800)
        await zoomOut()
        // Now your own page: await click("input"); await type("hello"); await press("Enter")
      },
    },
  },
}
`

const workflow = `name: pagereel
on:
  workflow_dispatch:
permissions:
  contents: read
jobs:
  scenes:
    runs-on: ubuntu-latest
    outputs:
      names: \${{ steps.list.outputs.names }}
    steps:
      - uses: actions/checkout@v4
      - run: npm ci # the config may import from your project
      - id: list
        run: echo "names=\$(npx -y github:opencue/pagereel --list)" >> "\$GITHUB_OUTPUT"
  record:
    needs: scenes
    runs-on: ubuntu-latest
    strategy:
      matrix:
        scene: \${{ fromJSON(needs.scenes.outputs.names) }}
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build
      - uses: opencue/pagereel@main
        with:
          scene: \${{ matrix.scene }}
          args: --sheet
      - uses: actions/upload-artifact@v4
        with:
          name: reel-\${{ matrix.scene }}
          path: reel
`

export async function init(folder) {
  const configPath = join(folder, "reel.config.mjs")
  const workflowPath = join(folder, ".github/workflows/reel.yml")
  for (const path of [configPath, workflowPath]) {
    try {
      await access(path)
    } catch (err) {
      if (err.code === "ENOENT") continue
      throw err
    }
    throw new Error(`File already exists: ${path}`)
  }
  await mkdir(join(folder, ".github", "workflows"), { recursive: true })
  await writeFile(configPath, config)
  await writeFile(workflowPath, workflow)
  return [configPath, workflowPath]
}
