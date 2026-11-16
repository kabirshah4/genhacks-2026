// Printed disc labels, drawn on a canvas and used as a texture.
// The canvas is the whole disc face: its centre is the disc centre and its edge
// is the outer edge of the printable area. The centre hole is cut by geometry.

import type { StyleId } from '@/engine/styles.ts'

export type LabelInfo = {
  id: StyleId
  name: string
  burned: boolean // false = blank CD-R waiting for a hum
  keyName?: string
  chords?: string
  bpm: number
  art?: string // custom cover drawn in the Crate (PNG data URL)
}

const SIZE = 1024
const C = SIZE / 2
const SYS = 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif'
const SERIF = '"New York", "Iowan Old Style", Georgia, serif'
const HAND = '"Bradley Hand", "Marker Felt", "Segoe Print", cursive'

export function drawLabel(info: LabelInfo): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = cv.height = SIZE
  const g = cv.getContext('2d')!
  g.save()
  g.beginPath()
  g.arc(C, C, C, 0, Math.PI * 2)
  g.clip()

  if (!info.burned) blank(g, info)
  else if (info.id === 'lofi') lofi(g, info)
  else if (info.id === 'trap') trap(g, info)
  else boombap(g, info)

  g.restore()
  return cv
}

function centered(g: CanvasRenderingContext2D, text: string, y: number, font: string, color: string, tracking = 0) {
  g.font = font
  g.fillStyle = color
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  ;(g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${tracking}px`
  g.fillText(text, C, y)
}

function details(g: CanvasRenderingContext2D, info: LabelInfo, ink: string, sub: string) {
  centered(g, `${info.keyName ?? ''}  ·  ${info.bpm} BPM`, 730, `600 40px ${SYS}`, ink, 2)
  if (info.chords) centered(g, info.chords, 790, `500 34px ${SYS}`, sub, 1)
  centered(g, 'GHOST BAND', 880, `700 22px ${SYS}`, sub, 8)
}

function blank(g: CanvasRenderingContext2D, info: LabelInfo) {
  // Silver CD-R face with faint printed rings and a handwritten note.
  g.fillStyle = '#e4e6ea'
  g.fillRect(0, 0, SIZE, SIZE)
  g.strokeStyle = 'rgba(0,0,0,0.06)'
  for (let r = 230; r < C; r += 24) {
    g.beginPath()
    g.arc(C, C, r, 0, Math.PI * 2)
    g.stroke()
  }
  centered(g, 'CD-R  ·  80 MIN  ·  700 MB', 250, `600 24px ${SYS}`, 'rgba(0,0,0,0.38)', 6)
  centered(g, info.name, 720, `56px ${HAND}`, 'rgba(30,30,40,0.75)')
  centered(g, 'hum to burn', 800, `40px ${HAND}`, 'rgba(30,30,40,0.45)')
}

function lofi(g: CanvasRenderingContext2D, info: LabelInfo) {
  g.fillStyle = '#ece3d3'
  g.fillRect(0, 0, SIZE, SIZE)
  // a low sun / moon
  g.fillStyle = '#f0b65a'
  g.beginPath()
  g.arc(C + 230, 250, 105, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = 'rgba(120,80,40,0.08)'
  for (let y = 0; y < SIZE; y += 6) g.fillRect(0, y, SIZE, 2) // paper grain
  centered(g, 'lo-fi', 225, `italic 600 140px ${SERIF}`, '#3b2f25', -2)
  details(g, info, '#3b2f25', 'rgba(59,47,37,0.6)')
}

function trap(g: CanvasRenderingContext2D, info: LabelInfo) {
  g.fillStyle = '#121212'
  g.fillRect(0, 0, SIZE, SIZE)
  g.lineWidth = 3
  for (let r = 240; r < C; r += 18) {
    g.strokeStyle = `rgba(255,${90 + (r % 60)},20,${0.14 + (r / C) * 0.18})`
    g.beginPath()
    g.arc(C, C, r, 0, Math.PI * 2)
    g.stroke()
  }
  centered(g, 'TRAP', 225, `900 150px ${SYS}`, '#ff5a1f', -4)
  details(g, info, '#ffffff', 'rgba(255,255,255,0.55)')
}

function boombap(g: CanvasRenderingContext2D, info: LabelInfo) {
  g.fillStyle = '#2d6a66'
  g.fillRect(0, 0, SIZE, SIZE)
  const bands = ['#e6b04a', '#d9653b', '#2d6a66']
  bands.forEach((col, i) => {
    g.fillStyle = col
    g.fillRect(0, 300 + i * 30, SIZE, 18)
  })
  centered(g, 'BOOM BAP', 235, `900 104px ${SYS}`, '#f5ecd9', -3)
  details(g, info, '#f5ecd9', 'rgba(245,236,217,0.65)')
}

/** The player's little LCD. */
export function drawLcd(cv: HTMLCanvasElement, text: string, sub: string) {
  const g = cv.getContext('2d')!
  // amber backlit LCD
  g.fillStyle = '#f2a23a'
  g.fillRect(0, 0, cv.width, cv.height)
  g.fillStyle = 'rgba(45,22,0,0.88)'
  g.textBaseline = 'middle'
  g.textAlign = 'left'
  g.font = `700 ${cv.height * 0.34}px ui-monospace, "SF Mono", Menlo, monospace`
  g.fillText(text, cv.height * 0.18, cv.height * 0.36)
  g.font = `500 ${cv.height * 0.22}px ui-monospace, "SF Mono", Menlo, monospace`
  g.fillStyle = 'rgba(45,22,0,0.62)'
  g.fillText(sub, cv.height * 0.18, cv.height * 0.74)
}

/** Tiny printed icon for a player button. */
export function drawButtonIcon(kind: 'play' | 'eject'): HTMLCanvasElement {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 128
  const g = cv.getContext('2d')!
  g.fillStyle = kind === 'play' ? '#ff5b1f' : '#dcd7cc'
  g.fillRect(0, 0, 128, 128)
  g.fillStyle = kind === 'play' ? '#fff4ec' : '#3a3833'
  if (kind === 'play') {
    // play/pause glyph
    g.beginPath()
    g.moveTo(34, 40)
    g.lineTo(62, 64)
    g.lineTo(34, 88)
    g.fill()
    g.fillRect(72, 40, 8, 48)
    g.fillRect(86, 40, 8, 48)
  } else {
    g.beginPath()
    g.moveTo(64, 34)
    g.lineTo(94, 70)
    g.lineTo(34, 70)
    g.fill()
    g.fillRect(34, 80, 60, 10)
  }
  return cv
}
