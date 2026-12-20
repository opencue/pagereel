export function keyCaps(key) {
  const names = {
    Control: "Ctrl", Meta: "⌘", Enter: "Enter ↵", " ": "Space",
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
  }
  // The final plus in Control++ is the key itself.
  return key.split(/\+(?=.)/).map((part) => Object.hasOwn(names, part) ? names[part] : part)
}

/** Runs inside the page, just below the pointer. */
export function installOverlay({ theme = "dark", attributes = {}, state } = {}) {
  const hostKey = Symbol.for("pagereel.overlay")
  const previous = window.__reelOverlay?.[hostKey]
  // The clock sees transitions on the host through document.getAnimations().
  const progress = "--pagereel-caption-progress"
  if (previous) previous.remove()
  else CSS.registerProperty({ name: progress, syntax: "<number>", inherits: true, initialValue: "1" })
  const host = document.createElement("div")
  for (const [name, value] of Object.entries(attributes)) host.setAttribute(name, value)
  host.setAttribute("aria-hidden", "true")
  host.style.cssText = "all:initial;position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;transform-origin:0 0"
  const root = host.attachShadow({ mode: "closed" })
  const style = document.createElement("style")
  const light = theme === "light"
  style.textContent = `
    section{position:absolute;inset:5% 10%;display:grid;grid-template:auto 1fr auto auto / 100%;justify-items:center;
      font:500 16px/1.4 Inter,system-ui,sans-serif;letter-spacing:-.02em;text-align:center;direction:ltr}
    p,kbd{box-sizing:border-box;color:${light ? "#171717" : "#fafafa"};background:${light ? "#fffffff2" : "#000d"};
      border:1px solid ${light ? "#0002" : "#fff3"};box-shadow:0 2px 8px #0002}
    p{grid-area:4/1;align-self:end;margin:10px 0 0;padding:9px 18px;border-radius:22px;max-width:100%;
      white-space:pre-wrap;overflow-wrap:anywhere;opacity:var(${progress});--slide:7px;
      transform:translateY(calc(var(--slide) * (1 - var(${progress}))))}
    p.top{grid-row:1;align-self:start;margin:0 0 10px;--slide:-7px}
    /* Gone from 40% at once: WebP keeps traces of a change too small to store. */
    p.out{opacity:calc(var(--from) * (1 - .6 * var(${progress})));transform:none}
    div{grid-area:3/1;display:flex;gap:5px;flex-wrap:wrap;justify-content:center}
    kbd{font:600 14px/20px Inter,system-ui,sans-serif;min-width:32px;padding:5px 9px;border-radius:8px}
  `
  const box = document.createElement("section")
  const caps = document.createElement("div")
  box.append(caps)
  root.append(style, box)
  document.documentElement.append(host)

  function show(text, at) {
    if (text == null) return null
    const line = document.createElement("p")
    line.textContent = text
    line.classList.toggle("top", at === "top")
    box.append(line)
    return line
  }
  let current = show(state?.text, state?.at)
  let camera
  host.ontransitionend = (event) => {
    if (event.propertyName === progress) box.querySelector(".out")?.remove()
  }
  function caption(text, { at = "bottom" } = {}) {
    box.querySelector(".out")?.remove()
    if (current) {
      current.style.setProperty("--from", getComputedStyle(current).opacity)
      current.classList.add("out")
    }
    current = show(text, at)
    // Important: a page may switch off all transitions, and the end of this one clears the old words.
    host.style.setProperty("transition", "none", "important")
    host.style.setProperty(progress, "0")
    void host.offsetWidth // Give each change its own transition, even mid-fade.
    host.style.setProperty("transition", `${progress} .16s ease-out`, "important")
    host.style.setProperty(progress, "1")
  }
  function keys(list) {
    caps.replaceChildren()
    for (const label of list ?? []) {
      const cap = document.createElement("kbd")
      cap.textContent = label
      caps.append(cap)
    }
  }
  function view({ x, y, width, height, zoom }) {
    camera = { x, y, width, height, zoom }
    host.style.width = `${width * zoom}px`
    host.style.height = `${height * zoom}px`
    host.style.transform = `translate(${x}px,${y}px) scale(${1 / zoom})`
  }
  view(state?.view ?? { x: 0, y: 0, width: innerWidth, height: innerHeight, zoom: 1 })
  keys(state?.keys)
  window.__reelOverlay = {
    [hostKey]: host,
    caption, keys, view,
    state: () => ({
      text: current?.textContent ?? null,
      at: current?.classList.contains("top") ? "top" : "bottom",
      keys: caps.childElementCount ? Array.from(caps.children, (cap) => cap.textContent) : null,
      view: { ...camera },
    }),
  }
}
