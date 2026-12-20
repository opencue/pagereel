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
  },
}
