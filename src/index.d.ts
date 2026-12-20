import type { Page } from "playwright-core"

/** A selector (its centre), a point in CSS pixels, or an offset from a selector's centre. */
export type Target = string | [x: number, y: number] | { on: string; x?: number; y?: number }

export interface Frame {
  /** Space around the window, in CSS pixels. Default 48. */
  padding?: number
  /** Corner radius. Default 12. */
  radius?: number
  /** Any CSS background. */
  background?: string
  /** Default true. */
  shadow?: boolean
  /** A title bar, with this title if it is a text. Default false. */
  bar?: boolean | string
  /** Default "dark". */
  theme?: "dark" | "light"
}

/** For all scenes, or for one. */
export interface Settings {
  /** The page's width in CSS pixels. Default 960. */
  width?: number
  /** Default 540. */
  height?: number
  /** Device pixels per CSS pixel. Default 2. */
  scale?: number
  /** The finished picture's width, frame included. Default: as recorded. */
  outputWidth?: number
  /** Default 50. */
  fps?: number
  /** Default ["webp"]. */
  formats?: ("webp" | "gif" | "mp4")[]
  /** WebP quality, 0 to 100. Default 90: less leaves traces of earlier frames in dark gradients. */
  quality?: number
  /** Default "light". */
  colorScheme?: "dark" | "light" | "no-preference"
  /** The pointer; false hides it. Default size 20. */
  cursor?: false | { size?: number; attributes?: Record<string, string> }
  /** Background, window bar, round corners and shadow. Default false. */
  frame?: boolean | Frame
  /** Shows the keys that `press` presses. Default false. */
  keys?: boolean
  /** The look of captions and keys. Default dark. */
  overlay?: { theme?: "dark" | "light" }
  /** Records although the page reported an uncaught error. Default false. */
  ignoreErrors?: boolean
  /** A contact sheet per scene too. Default false. */
  sheet?: boolean
}

export interface Stage {
  page: Page
  /** Puts the pointer there at once. */
  place(target: Target): Promise<void>
  /** Glides there. Without a duration (ms), farther takes longer. */
  move(target: Target, duration?: number): Promise<void>
  /** Glides to the target, if there is one, and clicks. */
  click(target?: Target, duration?: number): Promise<void>
  down(): Promise<void>
  up(): Promise<void>
  /** Presses, pulls, lets go. The pull takes 700 ms by default. */
  drag(from: Target, to: Target, duration?: number): Promise<void>
  /** Types letter by letter, 110 ms apart by default. */
  type(text: string, options?: { delay?: number }): Promise<void>
  /** A key or a combination, such as "Control+K". */
  press(key: string): Promise<void>
  /** Scrolls the page by this many pixels, in 900 ms by default. */
  scroll(by: number, duration?: number): Promise<void>
  /** Lets time (ms) pass. */
  wait(duration: number): Promise<void>
  /** Brings the camera closer: level 2 in 900 ms by default. */
  zoom(target: Target, options?: { level?: number; duration?: number }): Promise<void>
  /** Back to the whole page, in 900 ms by default. */
  zoomOut(duration?: number): Promise<void>
  /** While zoomed in, keeps the pointer in view. Default true. */
  follow(on?: boolean): void
  /** Words over the picture; null takes them away. At the bottom by default. */
  caption(text: string | null, options?: { at?: "bottom" | "top" }): Promise<void>
}

export interface Scene extends Settings {
  /** Added to the address of the page. */
  path?: string
  /** Where the pointer starts, and returns to at the end. */
  start?: Target
  /** False: the pointer stays where it ends. Default true. */
  loop?: boolean
  /** Fills the scene up to this many ms. */
  length?: number
  /** An expression or function in the page that answers true, not with a promise. */
  ready?: string | (() => unknown)
  /** Steps before the recording starts. */
  prepare?(stage: Stage): Promise<void> | void
  run?(stage: Stage): Promise<void> | void
  /** Before every frame. `progress` needs a `length`. */
  onFrame?(moment: { page: Page; time: number; progress: number }): unknown
}

export interface Reel extends Settings {
  /** A built folder to serve; or use `url`. */
  serve?: string
  url?: string
  /** Where the files go. Default "reel". */
  out?: string
  /** Scenes recorded at the same time. Default 1. */
  jobs?: number
  /** Path of a browser. Default: Chrome, or Playwright's Chromium. */
  browser?: string
  /** Browser flags. */
  args?: string[]
  scenes: Record<string, Scene>
}

export interface SceneResult {
  name: string
  frames: number
  seconds: number
  /** Uncaught page errors (with `ignoreErrors`). */
  errors: string[]
  files: string[]
}

export interface RecordOptions extends Omit<Reel, "scenes" | "serve" | "url"> {
  /** Only these scenes. */
  only?: string[]
  onScene?(result: SceneResult): void
}

/** Gives a config its types in an editor. */
export function defineReel(config: Reel): Reel
/** Records the scenes of a config. */
export function record(config: Reel, options?: RecordOptions): Promise<SceneResult[]>
