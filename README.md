# pagereel

Smooth README demos of real web pages. You script the pointer; pagereel draws every frame.

<img src="https://raw.githubusercontent.com/opencue/pagereel/main/docs/shop.webp" width="100%" alt="The camera follows the pointer into a shop: it adds a lamp to the cart, then finds a notebook with Ctrl+K">

Screen recorders drop frames when the machine is busy. pagereel stops the page's clock instead: timers,
`requestAnimationFrame`, CSS animations, `Date` and `performance.now()` move one frame at a time, however long a
frame takes to draw. The result is equally smooth on a laptop, under load, or on a free GitHub runner.

- **A real pointer.** Hover, press, pull and type are genuine browser input, along a hand-like curve.
- **A camera.** Zoom in on what matters, crisp at every level, and follow the pointer.
- **A frame.** Background, window bar, rounded corners and shadow; captions and pressed keys on top.
- **Clean loops.** The pointer returns to where it started.
- **WebP, GIF or MP4**, and a contact sheet to check a recording at a glance.
- **On GitHub Actions**, one runner per scene, so your own machine does nothing.

## Start

Needs Node 22, ffmpeg and Chrome (or `npx playwright install chromium`).

```bash
npx github:opencue/pagereel init      # a first config and a GitHub workflow
npx github:opencue/pagereel --sheet   # record it
```

```js
// reel.config.mjs
export default {
  serve: "dist",          // a built site, or `url: "http://localhost:5173/"`
  out: "docs",
  width: 720, height: 324, outputWidth: 1080,
  scenes: {
    deploy: {
      path: "?demo",
      start: [360, 290],
      run: async ({ click, type, wait }) => {
        await click("input")
        await type("pagereel")
        await click("button")
        await wait(1500)
      },
    },
  },
}
```

### In a scene

| | |
|---|---|
| `move(target, ms?)` | glide there; farther takes longer |
| `click(target?)`, `down()`, `up()` | press |
| `drag(from, to, ms?)` | press, pull, let go |
| `type(text)`, `press(key)` | keyboard |
| `scroll(px, ms?)`, `wait(ms)` | time passes |
| `zoom(target, { level = 2, duration })`, `zoomOut(ms?)` | the camera; `scroll` first if the target is out of view |
| `follow(true)` | while zoomed in, keep the pointer in view |
| `caption(text, { at: "top" })`, `caption(null)` | words over the picture |
| `page` | the [Playwright page](https://playwright.dev/docs/api/class-page) |

A target is a selector, `[x, y]`, or `{ on: selector, x, y }` with an offset from its centre.

Use `wait` instead of Playwright's `waitFor…`: the page only moves while frames are drawn.

### Scene options

`path`, `start`, `run`, `length` (ms, fills up the end), `loop: false` (stay where the pointer ends),
`ready` (an expression or function to wait for, without promises), `prepare` (steps before recording), `onFrame({ page, time, progress })`.

### Frame, captions and keys

```js
frame: { bar: "example.com", padding: 48, radius: 12, background: "linear-gradient(#111, #000)", theme: "dark" },
keys: true,                    // shows what `press` presses
overlay: { theme: "light" },   // captions and keys
```

`frame: true` takes the defaults. `outputWidth` is the width of the finished picture, frame included.

### Settings, for all scenes or one

`width`, `height`, `scale` (2), `outputWidth`, `fps` (50), `formats` (`["webp"]`), `quality` (90; less leaves traces of earlier frames in dark gradients), `colorScheme`,
`cursor` (`false`, or `{ size, attributes }`), `frame`, `keys`, `overlay`, `jobs` (scenes at the same time, 1), `browser` (a path), `args` (browser flags), `ignoreErrors` (an uncaught error in the page fails the recording otherwise).

A scene that fails leaves its earlier files as they were; scenes recorded before it keep their new ones.

## On GitHub Actions

```yaml
jobs:
  scenes:
    runs-on: ubuntu-latest
    outputs:
      names: ${{ steps.list.outputs.names }}
    steps:
      - uses: actions/checkout@v4
      - run: npm ci # the config may import from your project
      - id: list
        run: echo "names=$(npx -y github:opencue/pagereel --list)" >> "$GITHUB_OUTPUT"
  record:
    needs: scenes
    runs-on: ubuntu-latest
    strategy:
      matrix:
        scene: ${{ fromJSON(needs.scenes.outputs.names) }}
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build
      - uses: opencue/pagereel@main
        with:
          scene: ${{ matrix.scene }}
          args: --sheet
      - uses: actions/upload-artifact@v4
        with:
          name: reel-${{ matrix.scene }}
          path: reel
```

The action installs ffmpeg and the Inter font; name other Ubuntu font packages in `fonts`.

## Limits

`<video>`, animated images, web workers and iframes keep their own time.

## License

MIT
