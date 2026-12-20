import { createReadStream } from "node:fs"
import { realpath, stat } from "node:fs/promises"
import { createServer } from "node:http"
import { extname, join, sep } from "node:path"

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".woff2": "font/woff2", ".wasm": "application/wasm",
}

/** A static server for a built site, on this machine only. */
export async function serve(folder) {
  const root = await realpath(folder)
  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, "http://localhost")
      let file = await realpath(join(root, decodeURIComponent(pathname)))
      if ((await stat(file)).isDirectory()) file = await realpath(join(file, "index.html"))
      if (!file.startsWith(root + sep)) throw new Error("outside the folder")
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" })
      createReadStream(file).on("error", () => response.destroy()).pipe(response)
    } catch {
      response.writeHead(404).end("Not found")
    }
  })
  await new Promise((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done))
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => (server.closeAllConnections(), server.close()) }
}
