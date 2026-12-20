import test from "node:test"
import assert from "node:assert/strict"
import { createCamera } from "../src/camera.mjs"

const viewport = { width: 960, height: 540 }
const camera = (ms = 20) => createCamera({ ...viewport, ms })
const full = { x: 0, y: 0, ...viewport, zoom: 1 }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " != " + b)

function advance(c, count, pointer = [480, 270]) {
  return Array.from({ length: count }, () => {
    c.step(pointer)
    const v = c.view()
    assert.ok(v.zoom >= 1 && v.zoom <= 6)
    assert.ok(v.x >= 0 && v.x + v.width <= 960 + 1e-10)
    assert.ok(v.y >= 0 && v.y + v.height <= 540 + 1e-10)
    near(v.width * v.zoom, 960)
    near(v.height * v.zoom, 540)
    if (v.zoom === 1) assert.deepEqual(v, full)
    return v
  })
}

test("reaches each corner exactly and resets at different frame rates", () => {
  for (const ms of [10, 20, 1000 / 30, 1000 / 60]) {
    const c = camera(ms)
    const frames = Math.round(900 / ms)
    assert.deepEqual(c.view(), full)
    for (const [x, y] of [[0, 0], [960, 540], [0, 540], [960, 0]]) {
      c.to({ x, y, zoom: 10 })
      advance(c, frames - 1)
      assert.equal(c.moving(), true)
      advance(c, 1)
      assert.equal(c.moving(), false)
      assert.deepEqual(c.view(), { x: x && 800, y: y && 450, width: 160, height: 90, zoom: 6 })
      c.reset()
      advance(c, frames)
      assert.deepEqual(c.view(), full)
    }
  }
})

test("geometric zoom moves the target steadily towards the centre", () => {
  const c = camera()
  c.to({ x: 780, y: 180, zoom: 4 }, 1000)
  const views = advance(c, 50)
  near(views[24].zoom, 2)
  let distance = 300
  for (const v of views) {
    const next = (780 - v.x) * v.zoom - 480
    assert.ok(next >= 0 && next <= distance && distance - next < 25)
    near((180 - v.y) * v.zoom - 270, -0.3 * next)
    distance = next
  }
  assert.deepEqual(c.view(), { x: 660, y: 112.5, width: 240, height: 135, zoom: 4 })
})

test("interruptions preserve pan and zoom velocity and land on the new frame", () => {
  for (const x of [240, 720]) {
    const c = camera()
    c.to({ x: 720, y: 360, zoom: 4 }, 1000)
    const views = advance(c, 25)
    const a = views.at(-2)
    const b = views.at(-1)
    c.to({ x, y: 180, zoom: 1.5 }, 800)
    assert.deepEqual(c.view(), b)
    const [next] = advance(c, 40)
    for (const key of ["x", "y", "zoom"]) {
      const speed = b[key] - a[key]
      assert.ok(speed > 0)
      assert.ok(Math.abs(next[key] - b[key] - speed) < speed * 0.12)
    }
    assert.deepEqual(c.view(), { x: x === 240 ? 0 : 320, y: 0, width: 640, height: 360, zoom: 1.5 })
    assert.equal(c.moving(), false)
  }
})

test("fit uses CSS padding on both sides and honours the cap", () => {
  const c = camera()
  c.fit({ x: 300, y: 200, width: 384, height: 80 })
  advance(c, 45)
  assert.deepEqual(c.view(), { x: 252, y: 105, width: 480, height: 270, zoom: 2 })
  c.fit({ x: 0, y: 0, width: 20, height: 135 }, { padding: 0, max: 5 }, 0)
  assert.equal(c.view().zoom, 4)
  c.fit({ x: 0, y: 0, width: 20, height: 20 }, {}, 0)
  assert.equal(c.view().zoom, 3)
  c.to({ x: 0, y: 0, zoom: -1 }, 0)
  assert.deepEqual(c.view(), full)
})

test("follow ignores small movements and drifts deterministically outside the dead zone", () => {
  function run(ms) {
    const c = camera(ms)
    c.follow(true)
    advance(c, 1, [960, 540])
    assert.deepEqual(c.view(), full)
    c.to({ x: 480, y: 270 }, 0)
    const initial = c.view()
    advance(c, 10, [510, 250])
    assert.deepEqual(c.view(), initial)
    const path = advance(c, 400 / ms, [680, 375])
    assert.ok(path[0].x > initial.x && path[0].x < path.at(-1).x)
    assert.ok(path[0].y > initial.y && path[0].y < path.at(-1).y)
    c.follow(false)
    advance(c, 10, [0, 0])
    assert.deepEqual(c.view(), path.at(-1))
    return path
  }
  const path = run(20)
  assert.deepEqual(run(20), path)
  near(run(10).at(-1).x, path.at(-1).x)
})

test("rejects non-finite inputs before changing state", () => {
  const c = camera()
  for (const value of [Infinity, -Infinity, NaN]) {
    assert.throws(() => camera(value), /finite/)
    assert.throws(() => c.to({ x: 1, y: 2, zoom: value }), /finite/)
    assert.throws(() => c.fit({ x: 0, y: 0, ...viewport }, { max: value }), /finite/)
    assert.throws(() => c.reset(value), /finite/)
    assert.throws(() => c.step([value, 0]), /finite/)
  }
  assert.deepEqual(c.view(), full)
  assert.equal(c.moving(), false)
})

test("following never loses a fast pointer", () => {
  const camera = createCamera({ width: 960, height: 540, ms: 20 })
  camera.to({ x: 120, y: 135, zoom: 4 }, 200)
  for (let i = 0; i < 12; i++) camera.step([120, 135])
  camera.follow(true)
  for (let i = 1; i <= 10; i++) {
    const [x, y] = [120 + 72 * i, 135 + 39 * i]
    camera.step([x, y])
    const view = camera.view()
    assert.ok(x > view.x && x < view.x + view.width && y > view.y && y < view.y + view.height, `${x},${y}`)
    assert.ok(view.x >= 0 && view.x + view.width <= 960 && view.y >= 0 && view.y + view.height <= 540)
  }
})

test("a zoom away from a resting pointer stays, and comes back gently once it moves", () => {
  const camera = createCamera({ width: 960, height: 540, ms: 20 })
  camera.follow(true)
  camera.step([120, 270])
  camera.to({ x: 840, y: 270, zoom: 4 }, 200)
  for (let i = 0; i < 60; i++) camera.step([120, 270])
  assert.equal(camera.view().x, 720)
  let { x } = camera.view()
  for (let i = 0; i < 100; i++) {
    camera.step([121, 270])
    assert.ok(Math.abs(camera.view().x - x) < 120, `${x} to ${camera.view().x}`)
    x = camera.view().x
  }
  assert.ok(x < 121 && x + 240 > 121)
})

test("a pointer that appears after the zoom is followed, one put down before it is not", () => {
  for (const [before, after] of [[undefined, [100, 100]], [[500, 300], [100, 100]], [[100, 100], [100, 100]]]) {
    const camera = createCamera({ width: 960, height: 540, ms: 20 })
    camera.follow(true)
    camera.step(undefined)
    camera.to({ x: 840, y: 270, zoom: 4 }, 200, before)
    for (let i = 0; i < 12; i++) camera.step(before)
    assert.equal(camera.view().x, 720)
    for (let i = 0; i < 100; i++) camera.step(after)
    const { x, width } = camera.view()
    if (String(before) === String(after)) assert.equal(x, 720)
    else assert.ok(x < 100 && x + width > 100, `${before}: ${x}`)
  }
})
