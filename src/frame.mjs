import { join } from "node:path"

const even = (n) => Math.ceil(n / 2) * 2

export function frameLayout({ width, height, scale, frame = {} }) {
  const { padding = 48, radius = 12, bar = false } = frame
  for (const [name, value] of Object.entries({ width, height, scale })) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`)
  }
  for (const [name, value] of Object.entries({ padding, radius })) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`frame.${name} must be a non-negative number`)
  }
  const x = even(padding * scale)
  const y = x + (bar === false ? 0 : even(36 * scale))
  const w = Math.round(width * scale)
  const h = Math.round(height * scale)
  if (!w || !h || !Number.isSafeInteger(even(w) + 2 * x) || !Number.isSafeInteger(even(h) + x + y)) {
    throw new Error("Invalid scaled frame dimensions")
  }
  return { x, y, width: even(w) + 2 * x, height: even(h) + x + y }
}

export async function drawFrame(browser, options) {
  const layout = frameLayout(options)
  const { x, y, width, height } = layout
  const { folder, scale, frame = {}, base } = options
  const { background = "radial-gradient(110% 130% at 50% 0, #34343b, #09090b)", radius = 12, shadow = true, theme = "dark", bar } = frame
  const back = join(folder, "back.png")
  const mask = join(folder, "mask.png")
  const w = Math.round(options.width * scale)
  const h = Math.round(options.height * scale)
  const r = Math.min(radius * scale, w / 2, h / 2)
  const top = y - x
  const light = theme === "light"
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  try {
    const page = await context.newPage()
    await page.setContent(`<!doctype html><style>
      main { position:absolute; left:${x}px; top:${x}px; width:${w}px; height:${h + top}px;
        overflow:hidden; border-radius:${r}px; background:${light ? "#eff0f3" : "#18181b"};
        box-shadow:0 0 0 ${scale}px ${light ? "#0000001a" : "#ffffff24"}${shadow ? `, 0 ${14 * scale}px ${38 * scale}px #0008` : ""} }
      header { position:relative; font:500 ${13 * scale}px/${top}px system-ui;
        text-align:center; color:${light ? "#393a40" : "#ededf1"} }
      div { margin:0 ${76 * scale}px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
      header::before { content:""; position:absolute; top:${top / 2 - 5 * scale}px; left:${14 * scale}px;
        width:${10 * scale}px; height:${10 * scale}px; border-radius:50%; background:#ff605c;
        box-shadow:${16 * scale}px 0 #ffbd44, ${32 * scale}px 0 #00ca4e }
    </style><main>${top ? "<header><div></div></header>" : ""}</main>`)
    await page.evaluate(async ({ background, bar, base }) => {
      // `url(/photo.jpg)` is a picture of the recorded site.
      if (base) document.head.appendChild(document.createElement("base")).href = base
      document.documentElement.style.background = background
      if (typeof bar === "string") document.querySelector("div").textContent = bar
      // A screenshot does not wait for the pictures of a background.
      const { backgroundImage } = getComputedStyle(document.documentElement)
      const late = new Promise((_, reject) => setTimeout(reject, 20000))
      await Promise.all([...backgroundImage.matchAll(/url\("((?:[^"\\]|\\.)*)"\)/g)].map(async ([, url]) => {
        const picture = new Image()
        picture.src = url.replace(/\\(.)/g, "$1")
        await Promise.race([picture.decode(), late]).catch(() => {
          throw new Error(`The frame's background picture did not load: ${url.slice(0, 200)}`)
        })
      }))
    }, { background, bar, base })
    await page.screenshot({ path: back })
    await page.setContent(`<!doctype html><style>
      html { background:black }
      body { margin:0; width:${w}px; height:${h}px; background:white;
        border-radius:${top ? "0 0" : `${r}px ${r}px`} ${r}px ${r}px }
    </style><body></body>`)
    await page.screenshot({ path: mask, clip: { x: 0, y: 0, width: w, height: h } })
    return { back, mask, ...layout }
  } finally {
    await context.close()
  }
}
