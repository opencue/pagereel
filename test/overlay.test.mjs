import assert from "node:assert/strict"
import { after, before, beforeEach, describe, test } from "node:test"
import { installClock } from "../src/clock.mjs"
import { installOverlay, keyCaps } from "../src/overlay.mjs"

test("keyCaps keeps modifier order and labels special keys", () => {
  for (const [key, expected] of [
    ["Control+Shift+K", ["Ctrl", "Shift", "K"]],
    ["Meta+K", ["⌘", "K"]],
    ["Enter", ["Enter ↵"]],
    ["ArrowDown", ["↓"]],
    ["ArrowUp", ["↑"]],
    ["Alt+ArrowLeft", ["Alt", "←"]],
    ["Shift+ArrowRight", ["Shift", "→"]],
    [" ", ["Space"]],
    ["Space", ["Space"]],
    ["F12", ["F12"]],
    ["a", ["a"]],
  ]) assert.deepEqual(keyCaps(key), expected, key)
})

test("keyCaps distinguishes the plus key from a separator", () => {
  assert.deepEqual(keyCaps("+"), ["+"])
  assert.deepEqual(keyCaps("Control++"), ["Ctrl", "+"])
  assert.deepEqual(keyCaps("Meta+Shift++"), ["⌘", "Shift", "+"])
})

describe("overlay", () => {
  let browser, page
  const attributes = { "data-test-overlay": "" }
  before(async () => {
    const { chromium } = await import("playwright-core")
    const options = { headless: true, args: ["--hide-scrollbars", "--force-color-profile=srgb", "--enable-unsafe-swiftshader"] }
    try {
      browser = await chromium.launch({ ...options, channel: "chrome" })
    } catch {
      browser = await chromium.launch(options)
    }
    page = await browser.newPage({ viewport: { width: 640, height: 360 } })
    await page.addInitScript(installClock)
    await page.addInitScript(() => {
      // Keep the real closed root for measurements in this test page only.
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (options) {
        window.root = attach.call(this, options)
        return window.root
      }
    })
  })
  after(() => browser?.close())
  beforeEach(async () => {
    await page.goto("data:text/html,<!doctype html>")
    await page.evaluate(installOverlay, { attributes })
  })

  test("captions and caps display literal text inside a closed shadow root", async () => {
    const text = "<b>Save & close</b>"
    const result = await page.evaluate(async (text) => {
      window.__reelOverlay.caption(text)
      window.__reelOverlay.keys(["<i>K</i>"])
      await window.__reel.step(300)
      const { host } = window.root
      return {
        closed: host.shadowRoot === null, hidden: host.getAttribute("aria-hidden"),
        pointer: getComputedStyle(host).pointerEvents, z: getComputedStyle(host).zIndex,
        content: ["p", "kbd"].map((selector) => root.querySelector(selector).textContent),
        markup: Boolean(root.querySelector("b,i")),
      }
    }, text)
    assert.deepEqual(result, {
      closed: true, hidden: "true", pointer: "none", z: "2147483646",
      content: [text, "<i>K</i>"], markup: false,
    })
  })

  test("view keeps wrapped text and keys in place at 2x zoom", async () => {
    const [normal, zoomed] = await page.evaluate(async () => {
      window.__reelOverlay.caption("x".repeat(120))
      window.__reelOverlay.keys(["⌘", "K"])
      await window.__reel.step(300)
      const measure = (x, y, zoom) => {
        window.__reelOverlay.view({ x, y, width: 640 / zoom, height: 360 / zoom, zoom })
        return ["p", "kbd"].map((selector) => {
          const rect = root.querySelector(selector).getBoundingClientRect()
          return [(rect.x - x) * zoom, (rect.y - y) * zoom, rect.width * zoom, rect.height * zoom]
        })
      }
      return [measure(0, 0, 1), measure(100, 54, 2)]
    })
    assert.deepEqual(zoomed, normal)
    const [[, top, width, height], [, keyTop, , keyHeight]] = normal
    assert.ok(width > 0 && width <= 640 * 0.8 && height > 50)
    assert.ok(keyHeight > 0 && keyTop + keyHeight < top)
  })

  test("the stepped clock drives entrance, cross-fade and dismissal", async () => {
    const [entering, both, last, leaving, gone] = await page.evaluate(async () => {
      const sample = async (ms) => {
        await window.__reel.step(ms)
        return [...root.querySelectorAll("p")].map((p) => Number(getComputedStyle(p).opacity))
      }
      window.__reelOverlay.caption("First")
      const entering = await sample(60)
      await sample(200)
      window.__reelOverlay.caption("Second")
      const both = await sample(60)
      const last = await sample(200)
      window.__reelOverlay.caption(null)
      return [entering, both, last, await sample(60), await sample(200)]
    })
    const partial = (opacity) => opacity > 0 && opacity < 1
    assert.ok(partial(entering[0]))
    assert.ok(both.length === 2 && both.every(partial))
    assert.deepEqual(last, [1])
    assert.ok(partial(leaving[0]))
    assert.deepEqual(gone, [])
  })

  test("a page without transitions does not keep old words", async () => {
    const left = await page.evaluate(async () => {
      const style = document.createElement("style")
      style.textContent = "*, ::before { transition: none !important; animation: none !important }"
      document.head.append(style)
      window.__reelOverlay.caption("Gone soon")
      await window.__reel.step(300)
      const shown = root.querySelectorAll("p").length
      window.__reelOverlay.caption(null)
      await window.__reel.step(300)
      style.remove()
      return [shown, root.querySelectorAll("p").length]
    })
    assert.deepEqual(left, [1, 0])
  })

  test("reinstalling after navigation restores one visible overlay without animating", async () => {
    const state = await page.evaluate(async () => {
      window.__reelOverlay.caption("Find", { at: "top" })
      window.__reelOverlay.keys(["⌘", "K"])
      await window.__reel.step(300)
      return window.__reelOverlay.state()
    })
    await page.goto("data:text/html,<!doctype html><title>Next</title>")
    await page.evaluate(installOverlay, { attributes, state, theme: "light" })
    await page.evaluate(installOverlay, { attributes, state, theme: "light" })
    const result = await page.evaluate(() => {
      const p = root.querySelector("p")
      return {
        count: document.querySelectorAll("[data-test-overlay]").length, text: p.textContent,
        visible: p.getBoundingClientRect().height > 0 && getComputedStyle(p).opacity === "1",
        top: p.getBoundingClientRect().top < 100, animations: document.getAnimations().length + root.getAnimations().length,
        keys: [...root.querySelectorAll("kbd")].map((key) => key.textContent),
        state: window.__reelOverlay.state(),
      }
    })
    assert.deepEqual(result, { count: 1, text: "Find", visible: true, top: true, animations: 0, keys: ["⌘", "K"], state })
    await page.evaluate(() => window.__reelOverlay.keys(null))
    assert.equal(await page.evaluate(() => root.querySelector("kbd")), null)
  })
})
