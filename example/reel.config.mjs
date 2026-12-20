export default {
  serve: "site",
  width: 720,
  height: 324,
  outputWidth: 1080,
  scenes: {
    deploy: {
      start: [360, 290],
      run: async ({ click, type, wait }) => {
        await click("input")
        await type("pagereel")
        await click("button")
        await wait(1500)
      },
      length: 6400,
    },
    shop: {
      path: "shop.html",
      width: 960, height: 540, outputWidth: 1280,
      start: [480, 470],
      frame: { bar: "northwind.shop", padding: 56 },
      keys: true,
      run: async ({ caption, zoom, zoomOut, click, move, press, type, wait }) => {
        await wait(500)
        await caption("Add to the cart")
        await wait(500)
        await zoom(".card button", { level: 1.9 })
        await click(".card button")
        await wait(700)
        await caption(null)
        await zoomOut()
        await caption("Search from the keyboard")
        await wait(400)
        await press("Control+K")
        await wait(500)
        await zoom("#palette", { level: 1.6 })
        await type("note")
        await wait(500)
        await press("Enter")
        await caption(null)
        await zoomOut()
        await move("#cart")
        await wait(700)
      },
    },
  },
}
