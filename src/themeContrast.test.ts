// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8')

function readTokens(selector: string) {
  const block = css.split(`${selector} {`)[1]?.split('}')[0]
  if (!block) throw new Error(`Missing theme rule ${selector}`)
  return Object.fromEntries(
    Array.from(block.matchAll(/(--[\w-]+):\s*([^;]+);/g), ([, name, value]) => [name, value.trim()]),
  )
}

function readColour(tokens: Record<string, string>, name: string): number[] {
  const value = tokens[name]
  const alias = value?.match(/^var\((--[\w-]+)\)$/)
  if (alias) return readColour(tokens, alias[1])

  if (/^#[\da-f]{6}$/i.test(value)) {
    return [1, 3, 5].map((offset) => parseInt(value.slice(offset, offset + 2), 16))
  }

  const rgba = value?.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/)
  if (rgba) return rgba.slice(1).map(Number)
  throw new Error(`Unsupported colour for ${name}: ${value}`)
}

function composite(colour: number[], background: number[]) {
  const [red, green, blue, alpha = 1] = colour
  return [red, green, blue].map((channel, index) => channel * alpha + background[index] * (1 - alpha))
}

function luminance(colour: number[]) {
  const [red, green, blue] = colour.map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

const light = readTokens(':root')
const dark = { ...light, ...readTokens(':root[data-theme="dark"]') }
const surfaces = ['--bg', '--bg-accent', '--surface', '--surface-2', '--surface-3', '--elevated']

describe.each([{ theme: 'light', tokens: light }, { theme: 'dark', tokens: dark }])(
  '$theme theme contrast',
  ({ tokens }) => {
    function check(foreground: string, background: string, minimum: number, surface = background) {
      it(`${foreground} on ${background}${surface === background ? '' : ` over ${surface}`} meets ${minimum}:1`, () => {
        const base = readColour(tokens, surface)
        expect(base[3] ?? 1, `${surface} must be opaque`).toBe(1)
        const backdrop = composite(readColour(tokens, background), base)
        const front = luminance(composite(readColour(tokens, foreground), backdrop))
        const back = luminance(backdrop)
        expect((Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05)).toBeGreaterThanOrEqual(minimum)
      })
    }

    for (const surface of surfaces) {
      for (const text of ['--text', '--text-muted', '--text-subtle', '--primary']) {
        check(text, surface, 4.5)
      }
      check('--primary-active', surface, 3) // Filled button against its surrounding surface
      check('--danger', '--danger-soft', 3, surface) // Icon-only danger button
      check('--primary', '--primary-soft', 4.5, surface) // Category chip and badge
      check('--success', '--success-soft', 4.5, surface) // Shared badge
      check('--primary-text', '--primary-soft', 4.5, surface) // Active tab and ghost button
      check('--primary-text', '--primary-soft-strong', 4.5, surface) // Ghost button hover
    }

    for (const fill of ['--primary', '--primary-hover', '--primary-active']) {
      check('--on-primary', fill, 4.5) // Button labels and unread badge
    }
  },
)
