// Lets `node --test` load the page's TypeScript modules: resolves the "@/"
// alias that Vite and tsconfig use, and installs the browser globals the
// session store touches at import time. Node strips the types itself.
import { registerHooks } from "node:module"

const src = new URL("../src/", import.meta.url)

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith("@/")) return next(specifier, context)
    const [path, query] = specifier.slice(2).split("?")
    const file = /\.tsx?$/.test(path) ? path : path + ".ts"
    return next(new URL(file, src).href + (query ? "?" + query : ""), context)
  },
})

class MemoryStorage {
  #items = new Map()
  getItem(key) {
    return this.#items.has(key) ? this.#items.get(key) : null
  }
  setItem(key, value) {
    this.#items.set(key, String(value))
  }
  removeItem(key) {
    this.#items.delete(key)
  }
  clear() {
    this.#items.clear()
  }
}

Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true, writable: true })
globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(Date.now()), 0)
globalThis.cancelAnimationFrame = (id) => clearTimeout(id)
