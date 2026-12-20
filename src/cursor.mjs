/** Runs inside the page: draws the pointer, which browsers leave out of screenshots. */
export function installCursor({ attributes, size, at, held }) {
  const cursor = document.createElement("div")
  for (const [name, value] of Object.entries(attributes)) cursor.setAttribute(name, value)
  cursor.setAttribute("aria-hidden", "true")
  cursor.style.cssText = "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;transform:translate(-99px,-99px)"
  const root = cursor.attachShadow({ mode: "closed" })
  root.innerHTML = `<style>
    svg{position:absolute;left:${-size * 0.14}px;top:${-size * 0.08}px;width:${size}px;height:${size * 1.2}px;overflow:visible;transform-origin:14% 8%;transition:transform .14s cubic-bezier(.3,1.6,.6,1);filter:drop-shadow(0 2px 4px rgba(0,0,0,.5))}
    .down svg{transform:scale(.8)}
    i{position:absolute;left:${-size}px;top:${-size}px;width:${size * 2}px;height:${size * 2}px;border-radius:50%;background:rgba(150,150,160,.45);opacity:0}
    i.go{animation:ring .5s ease-out}
    @keyframes ring{from{opacity:1;transform:scale(.15)}to{opacity:0;transform:scale(1)}}
  </style><div><i></i><svg viewBox="0 0 22 26"><path d="M3 2v18l5-4.6 3.2 7.4 3.4-1.5-3.2-7.2H18z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg></div>`
  document.documentElement.append(cursor)
  const [box, ring] = [root.querySelector("div"), root.querySelector("i")]
  window.__reelCursor = {
    at: (x, y) => { cursor.style.transform = `translate(${x}px,${y}px)` },
    down: () => {
      box.className = "down"
      ring.className = ""
      void ring.offsetWidth // start the ring again
      ring.className = "go"
    },
    up: () => { box.className = "" },
  }
  // On a page the pointer was already on its way over.
  if (at) window.__reelCursor.at(...at)
  if (held) box.className = "down"
}
