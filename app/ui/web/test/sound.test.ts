import { test } from "node:test"
import assert from "node:assert/strict"

type Sound = typeof import("@/lib/sound")

let fresh = 0
// Each test gets its own copy of the module, which reads the preference as it loads.
const loadSound = (): Promise<Sound> => import(`@/lib/sound?case=${++fresh}`)

function withStorage<T>(descriptor: PropertyDescriptor, run: () => Promise<T>) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!
  Object.defineProperty(globalThis, "localStorage", { ...descriptor, configurable: true })
  return run().finally(() => Object.defineProperty(globalThis, "localStorage", original))
}

const blocked = () => {
  throw new DOMException("The operation is insecure.", "SecurityError")
}

test("sound is on by default and off when it was turned off", async () => {
  localStorage.clear()
  assert.equal((await loadSound()).soundEnabled(), true)
  localStorage.setItem("spec01:sound", "off")
  assert.equal((await loadSound()).soundEnabled(), false)
  localStorage.clear()
})

test("the module loads with sound on when reading storage throws", async () => {
  // Some browsers throw from the `localStorage` getter itself, others from its methods.
  await withStorage({ get: blocked }, async () => {
    const sound = await loadSound()
    assert.equal(sound.soundEnabled(), true)
    sound.setSoundEnabled(false)
    assert.equal(sound.soundEnabled(), false)
  })
  await withStorage({ value: { getItem: blocked, setItem: blocked } }, async () => {
    assert.equal((await loadSound()).soundEnabled(), true)
  })
})

test("the module loads with sound on where there is no storage at all", async () => {
  await withStorage({ value: undefined }, async () => {
    assert.equal((await loadSound()).soundEnabled(), true)
  })
})
