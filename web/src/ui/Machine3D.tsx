// HB-1 desk: a movable machine (modelled in Blender, docs/blender/mr1.blend) and discs
// you can drag onto it.
//
// Feel (Apple fluid-interface rules): 1:1 tracking that respects the grab point,
// ~8px hysteresis before a drag commits, release velocity handed to springs,
// flicks projected forward, rubber-band edges, everything interruptible.
//
// Browser budget: frameloop="demand" (we only render while something moves),
// rendering pauses when the scene is off-screen or the tab is hidden, DPR drops
// on slow devices; the model is ~300 KB / 14k triangles with baked ambient occlusion,
// and geometry/materials/textures are shared and disposed.

import { tipAt } from '@/ui/Tooltip.tsx'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { ContactShadows, Environment, Lightformer, PerformanceMonitor, useGLTF, useTexture } from '@react-three/drei'
import * as THREE from 'three'
import { drawLabel, type LabelInfo } from '@/three/labels.ts'
import { Spring, Spring3, project } from '@/three/spring.ts'

export type DeckDisc = LabelInfo & { uid: string }

export type DeckProps = {
  discs: DeckDisc[]
  inserted: string | null
  page: number // which page of the crate is in the tray
  perPage: number
  playing: boolean
  bpm: number
  lcd: [string, string]
  onInsert: (uid: string) => void
  onSeated: (uid: string) => void
  onEject: () => void
  onTogglePlay: () => void
  onShuffle: () => void
  onRecord: () => void
  onBpm: (bpm: number) => void
  onDelete?: (uid: string) => void
}

const MODEL = `${import.meta.env.BASE_URL}models/mr1.glb`
const AO = `${import.meta.env.BASE_URL}models/mr1_ao.png`
useGLTF.preload(MODEL)

// ---------------------------------------------------------------- disc geometry

// A real 120 mm CD, at 1 mm = 0.02 units: 15 mm hole, clear hub with a stacking ring,
// a bare mirror band, the printed label, and a thin clear outer edge. 1.2 mm thick.
const R_OUT = 1.2
const R_EDGE = 1.175 // printed area ends here; a clear polycarbonate lip remains
const R_PRINT = 0.46 // label starts here
const R_HUB = 0.33 // clear hub ends, mirror band begins
const R_STACK = 0.34 // stacking ring
const R_HOLE = 0.15
const R_LABEL = R_EDGE
const THICK = 0.024
const DRAG_Y = 1.25

const GEO = {
  label: new THREE.RingGeometry(R_PRINT, R_LABEL, 128, 1),
  mirror: new THREE.RingGeometry(R_HUB, R_PRINT, 128, 3),
  lip: new THREE.RingGeometry(R_EDGE, R_OUT, 128, 1),
  hub: new THREE.RingGeometry(R_HOLE, R_HUB, 64, 2),
  stack: new THREE.TorusGeometry(R_STACK, 0.006, 6, 96),
  data: new THREE.RingGeometry(0.23, R_EDGE, 128, 6),
  edge: new THREE.CylinderGeometry(R_OUT, R_OUT, THICK, 96, 1, true),
  glyph: new THREE.PlaneGeometry(1, 1),
}

// ---------------------------------------------------------------- textures

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  draw(c.getContext('2d')!)
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

// Bead-blasted aluminium: fine isotropic grain (roughness + tiny bump), like the real thing.
const GRAIN = canvasTex(
  512,
  512,
  (g) => {
    const img = g.createImageData(512, 512)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 120 + Math.random() * 40
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
    g.putImageData(img, 0, 0)
  },
  false,
)
GRAIN.wrapS = GRAIN.wrapT = THREE.RepeatWrapping
GRAIN.repeat.set(6, 6)

const glyphTex = (draw: (g: CanvasRenderingContext2D) => void) =>
  canvasTex(256, 256, (g) => {
    g.clearRect(0, 0, 256, 256)
    draw(g)
  })

const GLYPHS = {
  rec: glyphTex((g) => {
    g.fillStyle = '#ff4f12'
    g.beginPath()
    g.arc(128, 128, 30, 0, Math.PI * 2)
    g.fill()
  }),
  play: glyphTex((g) => {
    g.fillStyle = '#1b1b1b'
    g.beginPath()
    g.moveTo(108, 96)
    g.lineTo(156, 128)
    g.lineTo(108, 160)
    g.fill()
  }),
  eject: glyphTex((g) => {
    g.fillStyle = '#1b1b1b'
    g.beginPath()
    g.moveTo(128, 92)
    g.lineTo(160, 132)
    g.lineTo(96, 132)
    g.fill()
    g.fillRect(96, 144, 64, 12)
  }),
  shuf: glyphTex((g) => {
    g.fillStyle = '#1b1b1b'
    g.font = '600 96px "IBM Plex Mono", ui-monospace, monospace'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('S', 128, 134)
  }),
}

// Printed marks on the body (model name, labels) — dark ink on aluminium.
const PRINT = canvasTex(1024, 256, (g) => {
  g.clearRect(0, 0, 1024, 256)
  g.fillStyle = '#2a2a2a'
  g.font = '500 64px "IBM Plex Mono", ui-monospace, monospace'
  g.fillText('HB-1', 8, 80)
  g.font = '500 30px "IBM Plex Mono", ui-monospace, monospace'
  g.fillStyle = '#555'
  g.fillText('HUM-TO-BEAT', 10, 132)
})

// ---------------------------------------------------------------- materials

const MAT = {
  // bead-blasted aluminium scatters a lot: partly metallic, fairly rough, bright
  body: new THREE.MeshPhysicalMaterial({ color: '#b8babe', metalness: 0.72, roughness: 0.48, roughnessMap: GRAIN, bumpMap: GRAIN, bumpScale: 0.25, envMapIntensity: 1.1 }),
  part: new THREE.MeshPhysicalMaterial({ color: '#c4c6ca', metalness: 0.74, roughness: 0.4, roughnessMap: GRAIN, bumpMap: GRAIN, bumpScale: 0.2, envMapIntensity: 1.1 }),
  steel: new THREE.MeshStandardMaterial({ color: '#a7abb0', metalness: 1, roughness: 0.22 }),
  led: new THREE.MeshStandardMaterial({ color: '#ff5a1f', emissive: new THREE.Color('#ff5a1f'), emissiveIntensity: 2.2 }),
  // disc
  // the aluminium reflective layer seen through polycarbonate
  mirror: new THREE.MeshPhysicalMaterial({ color: '#d6dae0', metalness: 1, roughness: 0.08, iridescence: 1, iridescenceIOR: 1.7, iridescenceThicknessRange: [250, 900], clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.1, side: THREE.DoubleSide }),
  // clear polycarbonate: you can see the desk through the hub and the outer lip
  clear: new THREE.MeshPhysicalMaterial({ color: '#f2f6fa', metalness: 0, roughness: 0.03, transparent: true, opacity: 0.22, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4, side: THREE.DoubleSide, depthWrite: false }),
  stack: new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.1, transparent: true, opacity: 0.5, clearcoat: 1 }),
  edge: new THREE.MeshPhysicalMaterial({ color: '#e8edf2', roughness: 0.1, transparent: true, opacity: 0.55, clearcoat: 1 }),
}

// CD diffraction: the track (pitch ~1.6 µm) is a circular grating. Light of wavelength λ is
// sent towards the eye when  d · (L·r̂ + V·r̂) = m · λ,  with r̂ the radial direction (across the
// grooves). Brightest along the diameter where the grooves' tangent is perpendicular to (L+V),
// so you get the classic rainbow spokes; because the grooves are circles, the glare stays put
// while the disc spins — just like a real CD.
const DIFFRACTION = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  uniforms: {
    uL1: { value: new THREE.Vector3(-0.35, 1, 0.55).normalize() },
    uL2: { value: new THREE.Vector3(0.6, 0.8, -0.4).normalize() },
    uStrength: { value: 1.4 },
  },
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    varying vec3 vCenter;
    varying vec3 vNormal;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      vCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vNormal = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uL1;
    uniform vec3 uL2;
    uniform float uStrength;
    varying vec3 vWorld;
    varying vec3 vCenter;
    varying vec3 vNormal;

    // wavelength (nm) -> linear RGB, smooth approximation of the visible spectrum
    vec3 spectral(float w) {
      if (w < 380.0 || w > 750.0) return vec3(0.0);
      float x = (w - 380.0) / 370.0;
      vec3 c = vec3(
        smoothstep(0.55, 0.75, x) + 0.35 * (1.0 - smoothstep(0.0, 0.18, x)),
        smoothstep(0.18, 0.42, x) * (1.0 - smoothstep(0.6, 0.78, x)),
        1.0 - smoothstep(0.32, 0.5, x)
      );
      float edge = smoothstep(0.0, 0.08, x) * (1.0 - smoothstep(0.88, 1.0, x));
      return c * edge;
    }

    vec3 grating(vec3 L, vec3 V, vec3 N, vec3 r, vec3 t) {
      float u = abs(dot(L, r) + dot(V, r));
      float spoke = exp(-pow(dot(L + V, t) * 2.6, 2.0));
      vec3 col = vec3(0.0);
      for (int m = 1; m <= 3; m++) col += spectral(1600.0 * u / float(m)) / float(m);
      return col * spoke;
    }

    void main() {
      vec3 N = normalize(vNormal);
      vec3 V = normalize(cameraPosition - vWorld);
      if (dot(N, V) < 0.0) N = -N;
      vec3 r = vWorld - vCenter;
      r -= N * dot(r, N);
      float len = length(r);
      if (len < 1e-4) discard;
      r /= len;
      vec3 t = cross(N, r);
      vec3 col = grating(uL1, V, N, r, t) + 0.6 * grating(uL2, V, N, r, t);
      gl_FragColor = vec4(col * uStrength, 1.0);
    }`,
})

// ---------------------------------------------------------------- canvas

/** Rotation that turns a light at `pos` to face the middle of the desk. */
const facing = (pos: [number, number, number]) => {
  const o = new THREE.Object3D()
  o.position.set(...pos)
  o.lookAt(0, 0, 0)
  return o.rotation.clone()
}

export default function Deck3D(props: DeckProps) {
  const wrap = useRef<HTMLDivElement>(null)
  const [dpr, setDpr] = useState(1.5)
  const visible = useRef(true)

  // Pause rendering when the scene scrolls away or the tab is hidden.
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    let onScreen = true
    const sync = () => {
      visible.current = onScreen && document.visibilityState === 'visible'
    }
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting
      sync()
    })
    io.observe(el)
    document.addEventListener('visibilitychange', sync)
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  return (
    <div ref={wrap} className="h-full w-full touch-none select-none">
      <Canvas
        frameloop="demand"
        dpr={dpr}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        camera={{ fov: 26, near: 0.1, far: 80 }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.NeutralToneMapping // keeps printed colours true
          gl.toneMappingExposure = 1
        }}
        aria-hidden
      >
        <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(1.5)} />
        <ambientLight intensity={0.3} />
        <directionalLight position={[-3.5, 9, 5.5]} intensity={1.5} />
        <Environment resolution={256} frames={1}>
          {/* a softbox overhead, two strip lights and a warm fill: product-shot lighting */}
          <Lightformer form="rect" intensity={1.1} position={[0, 9, 0]} rotation-x={Math.PI / 2} scale={[14, 14, 1]} />
          <Lightformer form="rect" intensity={3.2} position={[-6, 6, -4]} rotation={facing([-6, 6, -4])} scale={[6, 4, 1]} />
          <Lightformer form="rect" intensity={2.4} position={[7, 3, -2]} rotation-y={-Math.PI / 2} scale={[2, 14, 1]} />
          <Lightformer form="rect" intensity={1.8} color="#fff3e6" position={[0, 3, 9]} rotation-y={Math.PI} scale={[14, 5, 1]} />
          <Lightformer form="ring" intensity={2} position={[3, 7, 5]} rotation={facing([3, 7, 5])} scale={1.5} />
          {/* low strips so the side walls catch light instead of reading as black */}
          <Lightformer form="rect" intensity={2.6} position={[-9, 0.9, 0]} rotation={facing([-9, 0.9, 0])} scale={[14, 1.6, 1]} />
          <Lightformer form="rect" intensity={2.2} position={[0, 0.9, 9]} rotation={facing([0, 0.9, 9])} scale={[14, 1.6, 1]} />
          <Lightformer form="rect" intensity={1.6} position={[9, 0.9, 0]} rotation={facing([9, 0.9, 0])} scale={[14, 1.6, 1]} />
        </Environment>
        <Suspense fallback={null}>
          <World {...props} visible={visible} />
        </Suspense>
        <ContactShadows position={[0, 0, 0]} opacity={0.5} scale={20} blur={2.4} far={2.2} resolution={512} />
      </Canvas>
    </div>
  )
}

// ---------------------------------------------------------------- layout
// The machine sits at the top of the desk, facing you; the disc tray runs along the bottom.

const SLOT_GAP = 2.2
const SLOT_SCALE = 0.82
const MACHINE_L = 1.8 // machine extent left of its centre (lanyard)
const MACHINE_R = 1.55 // right of its centre
const MACHINE_DEPTH = 5.4 // pin to knob

function useLayout(n: number, pageLabel: string) {
  const { size } = useThree()
  return useMemo(() => {
    const aspect = size.width / size.height
    const tall = aspect < 1.05
    const cols = 2
    const rows = Math.max(1, Math.ceil(n / cols))
    const trayW = cols * SLOT_GAP + 0.3
    const trayD = rows * SLOT_GAP + 0.3
    let machine: THREE.Vector3, tray: THREE.Vector3, needW: number, needD: number
    if (tall) {
      machine = new THREE.Vector3(0, 0, -(trayD + 0.7) / 2 - 0.2)
      tray = new THREE.Vector3(0, 0, machine.z + MACHINE_DEPTH / 2 + 0.55 + trayD / 2)
      needW = Math.max(trayW, MACHINE_L + MACHINE_R) + 0.8
      needD = MACHINE_DEPTH + 0.7 + trayD + 0.8
    } else {
      // crate tray on the left, machine on the right
      const span = trayW + 0.12 + 0.9 + MACHINE_L + MACHINE_R
      tray = new THREE.Vector3(-span / 2 + trayW / 2 + 0.06, 0, 0)
      machine = new THREE.Vector3(tray.x + trayW / 2 + 0.9 + MACHINE_L, 0, 0)
      needW = span + 1.0
      needD = Math.max(MACHINE_DEPTH, trayD) + 1.2
    }
    // fit the desk, looking almost straight down
    const fitH = Math.max(needD, needW / aspect)
    const h = fitH / (2 * Math.tan(THREE.MathUtils.degToRad(13)))
    const slots = Array.from({ length: n }, (_, i) => {
      const c = i % cols
      const r = Math.floor(i / cols)
      return new THREE.Vector3(tray.x + (c - (cols - 1) / 2) * SLOT_GAP, 0.085, tray.z + (r - (rows - 1) / 2) * SLOT_GAP)
    })
    return {
      camera: { pos: new THREE.Vector3(0, h, h * 0.16), look: new THREE.Vector3(0, 0, 0) },
      machine,
      bounds: tall ? { x: [-0.6, 0.6], z: [machine.z - 0.3, machine.z + 0.15] } : { x: [machine.x - 0.15, machine.x + 0.7], z: [-0.5, 0.5] },
      slots,
      slotScale: SLOT_SCALE,
      tray: { pos: tray, w: trayW, d: trayD, label: pageLabel },
    }
  }, [size.width, size.height, n, pageLabel])
}

/** Past an edge, things follow less and less (Apple's rubber-band formula). */
const rubber = (v: number, lo: number, hi: number, dim = 3, c = 0.55) => {
  const over = v < lo ? v - lo : v > hi ? v - hi : 0
  if (!over) return v
  const r = (over * dim * c) / (dim + c * Math.abs(over))
  return (over < 0 ? lo : hi) + r
}
const clamp = THREE.MathUtils.clamp

// ---------------------------------------------------------------- world

type DiscMode = 'slot' | 'drag' | 'toPlayer' | 'player'
type Press = { x: number; y: number; started: boolean; grabX: number; grabZ: number; hist: { t: number; x: number; z: number }[] }
type DiscRt = {
  pos: Spring3
  scale: Spring
  tiltX: Spring
  tiltZ: Spring
  spin: number
  spinVel: Spring
  mode: DiscMode
  delay: number
  seatedFired: boolean
  press: Press | null
  away: THREE.Vector3 // where an off-page disc waits
}

function World(p: DeckProps & { visible: React.RefObject<boolean> }) {
  const pages = Math.max(1, Math.ceil(p.discs.length / p.perPage))
  const layout = useLayout(p.perPage, `CRATE · PAGE ${p.page + 1}/${pages}`)
  const onPage = (i: number) => Math.floor(i / p.perPage) === p.page
  const slotFor = (i: number) => layout.slots[i % p.perPage]
  const awayFor = (dir: number) => new THREE.Vector3(layout.tray.pos.x, 0.085, layout.tray.pos.z + dir * (layout.tray.d + 7))
  const { camera, invalidate, size } = useThree()
  const gltf = useGLTF(MODEL) as unknown as GLTFModel
  const seatLocal = useMemo(() => gltf.scene.getObjectByName('seat')?.position.clone() ?? new THREE.Vector3(0, 0.6, -0.6), [gltf])
  const cb = useRef(p)
  // hover a disc and press Delete (or Backspace) to remove it
  const hoveredDisc = useRef<string | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      const uid = hoveredDisc.current
      if (!uid || !cb.current.onDelete) return
      e.preventDefault()
      hoveredDisc.current = null
      tipAt(null)
      document.body.style.cursor = ''
      cb.current.onDelete(uid)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    cb.current = p
    invalidate()
  })

  useEffect(() => {
    camera.position.copy(layout.camera.pos)
    camera.lookAt(layout.camera.look)
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, layout, invalidate])

  // ----- machine
  const machineGroup = useRef<THREE.Group>(null)
  const machine = useRef({ pos: new Spring3([layout.machine.x, 0, layout.machine.z], 0.45, 0.9), press: null as Press | null })
  useEffect(() => {
    machine.current.pos.target([layout.machine.x, 0, layout.machine.z])
    invalidate()
  }, [layout, invalidate])
  const seatWorld = () => {
    const m = machine.current.pos
    return new THREE.Vector3(m.x.value + seatLocal.x, seatLocal.y + THICK / 2, m.z.value + seatLocal.z)
  }

  // ----- discs
  const rts = useRef(new Map<string, DiscRt>())
  const discGroups = useRef(new Map<string, THREE.Group>())
  const rt = (id: string, i: number): DiscRt => {
    let r = rts.current.get(id)
    if (!r) {
      const away = awayFor(1)
      const s = onPage(i) ? slotFor(i) : away
      r = {
        away,
        pos: new Spring3([s.x, s.y, s.z], 0.4, 1),
        scale: new Spring(layout.slotScale, 0.35, 1),
        tiltX: new Spring(0, 0.3, 0.8),
        tiltZ: new Spring(0, 0.3, 0.8),
        spin: (i - 1) * 0.18, // nearly straight, so labels read
        spinVel: new Spring(0, 0.7, 1),
        mode: 'slot',
        delay: 0,
        seatedFired: false,
        press: null,
      }
      rts.current.set(id, r)
    }
    return r
  }

  // Follow the app's idea of which disc is in.
  useEffect(() => {
    p.discs.forEach((d, i) => {
      const r = rt(d.uid, i)
      if (r.mode === 'drag') return
      if (d.uid === p.inserted && r.mode === 'slot') {
        r.mode = 'toPlayer'
        r.seatedFired = false
        r.pos.configure(0.42, 1)
        r.pos.y.configure(0.55, 1)
      } else if (d.uid !== p.inserted && (r.mode === 'player' || r.mode === 'toPlayer')) {
        r.mode = 'slot'
        r.delay = 0.05
        r.pos.configure(0.45, 0.85)
      }
    })
    invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.inserted])

  // Turning the page: the new page slides up from below, the old one slides away the other way.
  const prevPage = useRef(p.page)
  useEffect(() => {
    if (prevPage.current === p.page) return // first mount: discs are already in place
    const dir = Math.sign(p.page - prevPage.current) || 1
    prevPage.current = p.page
    p.discs.forEach((d, i) => {
      const r = rt(d.uid, i)
      if (r.mode !== 'slot') return
      if (onPage(i)) {
        const sl = slotFor(i)
        r.pos.x.value = sl.x
        r.pos.z.value = sl.z + dir * (layout.tray.d + 3)
        r.pos.x.velocity = r.pos.z.velocity = 0
        r.pos.configure(0.5, 1)
      } else r.away = awayFor(-dir)
    })
    invalidate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.page])

  // parts (keys) animate via their own springs; World asks whether any is still moving
  const partsAnim = useRef<(dt: number) => boolean>(() => false)
  const frames = useRef(0)

  // ----- frame loop (only runs while something is moving; see invalidate below)
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1) // springs sub-step internally, so slow devices keep real-time speed
    let moving = false
    frames.current++

    const m = machine.current
    if (!m.press?.started) {
      const b = layout.bounds
      m.pos.x.target = clamp(m.pos.x.target, b.x[0], b.x[1])
      m.pos.z.target = clamp(m.pos.z.target, b.z[0], b.z[1])
      m.pos.step(dt)
      if (!m.pos.settled(0.002)) moving = true
    } else moving = true
    machineGroup.current?.position.set(m.pos.x.value, 0, m.pos.z.value)
    const seat = seatWorld()

    p.discs.forEach((d, i) => {
      const r = rt(d.uid, i)
      const g = discGroups.current.get(d.uid)
      if (!g) return
      const slot = onPage(i) ? slotFor(i) : r.away

      if (r.delay > 0) {
        r.delay -= dt
        if (r.delay <= 0) r.pos.y.velocity = 5 // eject pop
        moving = true
      } else if (r.mode === 'slot') {
        r.pos.target([slot.x, slot.y, slot.z])
        r.scale.target = layout.slotScale
      } else if (r.mode === 'toPlayer') {
        r.pos.target([seat.x, seat.y, seat.z])
        r.scale.target = 1
        if (r.pos.settled(0.012)) {
          r.mode = 'player'
          if (!r.seatedFired) {
            r.seatedFired = true
            cb.current.onSeated(d.uid)
          }
        }
      }

      if (r.mode === 'player') {
        r.pos.x.value = r.pos.x.target = seat.x
        r.pos.y.value = r.pos.y.target = seat.y
        r.pos.z.value = r.pos.z.target = seat.z
        r.pos.x.velocity = r.pos.y.velocity = r.pos.z.velocity = 0
      } else if (r.mode === 'drag') {
        r.pos.y.step(dt) // lift animates; x/z follow the pointer 1:1
        moving = true
      } else {
        r.pos.step(dt)
        r.tiltX.target = 0
        r.tiltZ.target = 0
        if (!r.pos.settled(0.003)) moving = true
      }
      r.scale.step(dt)
      r.tiltX.step(dt)
      r.tiltZ.step(dt)
      r.spinVel.target = r.mode === 'player' && p.playing ? Math.PI * 2 * 1.3 : 0
      r.spin += r.spinVel.step(dt) * dt
      if (!r.scale.settled() || !r.tiltX.settled() || !r.tiltZ.settled() || Math.abs(r.spinVel.value) > 0.01 || !r.spinVel.settled()) moving = true

      g.position.set(r.pos.x.value, r.pos.y.value, r.pos.z.value)
      g.rotation.set(r.tiltX.value, r.spin, r.tiltZ.value, 'XZY')
      g.scale.setScalar(r.scale.value)
    })

    if (partsAnim.current(dt)) moving = true
    if (moving && p.visible.current) invalidate()
  })

  // Dev-only test hook: where things are on screen, and how many frames have rendered.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const toScreen = (v: THREE.Vector3) => {
      const p2 = v.clone().project(camera)
      return { x: ((p2.x + 1) / 2) * size.width, y: ((1 - p2.y) / 2) * size.height }
    }
    const local = (name: string, dy = 0) => {
      const o = gltf.scene.getObjectByName(name)
      const v = o ? new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()) : new THREE.Vector3()
      return toScreen(v.add(new THREE.Vector3(machine.current.pos.x.value, dy, machine.current.pos.z.value)))
    }
    ;(window as unknown as { __deck: object }).__deck = {
      frames: () => frames.current,
      disc: (id: string) => {
        const i = p.discs.findIndex((d) => d.uid === id)
        const r = rt(id, i)
        return { ...toScreen(new THREE.Vector3(r.pos.x.value, r.pos.y.value, r.pos.z.value)), mode: r.mode }
      },
      seat: () => toScreen(seatWorld()),
      machine: () => local('screen'),
      knob: () => local('knob'),
      key: (k: 'play' | 'eject') => local(`key_${k}`),
    }
  })

  // ----- pointer helpers
  const plane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), -DRAG_Y), [])
  const desk = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), [])
  const hit = useMemo(() => new THREE.Vector3(), [])
  const capture = (e: ThreeEvent<PointerEvent>) => (e.target as unknown as { setPointerCapture?: (id: number) => void }).setPointerCapture?.(e.pointerId)
  const release = (e: ThreeEvent<PointerEvent>) => (e.target as unknown as { releasePointerCapture?: (id: number) => void }).releasePointerCapture?.(e.pointerId)
  const track = (press: Press, x: number, z: number) => {
    const now = performance.now()
    press.hist.push({ t: now, x, z })
    while (press.hist.length > 2 && now - press.hist[0].t > 100) press.hist.shift()
    const f = press.hist[0]
    const span = Math.max(1, now - f.t) / 1000
    return { vx: (x - f.x) / span, vz: (z - f.z) / span }
  }

  // ----- pointer: discs
  const discDown = (id: string, i: number) => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    capture(e)
    const r = rt(id, i)
    if (!e.ray.intersectPlane(plane, hit)) return
    r.press = { x: e.clientX, y: e.clientY, started: false, grabX: r.pos.x.value - hit.x, grabZ: r.pos.z.value - hit.z, hist: [{ t: performance.now(), x: r.pos.x.value, z: r.pos.z.value }] }
  }
  const discMove = (id: string, i: number) => (e: ThreeEvent<PointerEvent>) => {
    const r = rt(id, i)
    const press = r.press
    if (!press) return
    if (!press.started) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return
      press.started = true
      if (cb.current.inserted === id) cb.current.onEject() // pulling the disc out
      r.mode = 'drag'
      r.delay = 0
      r.pos.y.target = DRAG_Y
      document.body.style.cursor = 'grabbing'
    }
    if (!e.ray.intersectPlane(plane, hit)) return
    const x = hit.x + press.grabX
    const z = hit.z + press.grabZ
    const { vx, vz } = track(press, x, z)
    r.pos.x.value = x
    r.pos.z.value = z
    r.pos.x.velocity = vx
    r.pos.z.velocity = vz
    r.tiltZ.target = clamp(-vx * 0.03, -0.35, 0.35)
    r.tiltX.target = clamp(vz * 0.03, -0.35, 0.35)
    invalidate()
  }
  const discUp = (id: string, i: number) => (e: ThreeEvent<PointerEvent>) => {
    const r = rt(id, i)
    const press = r.press
    r.press = null
    release(e)
    document.body.style.cursor = ''
    if (!press) return
    invalidate()
    if (!press.started) {
      if (cb.current.inserted === id) cb.current.onTogglePlay()
      else cb.current.onInsert(id)
      return
    }
    const seat = seatWorld()
    const px = r.pos.x.value + project(r.pos.x.velocity, 0.99)
    const pz = r.pos.z.value + project(r.pos.z.velocity, 0.99)
    const near = Math.hypot(px - seat.x, pz - seat.z) < 1.5 || Math.hypot(r.pos.x.value - seat.x, r.pos.z.value - seat.z) < 1.2
    r.pos.configure(0.42, near ? 1 : 0.85) // velocity kept: the throw flows into the spring
    if (near) {
      r.mode = 'toPlayer'
      r.seatedFired = false
      r.pos.y.configure(0.55, 1)
      cb.current.onInsert(id)
    } else r.mode = 'slot'
  }

  // ----- pointer: machine (drag it around the desk)
  const machineDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    capture(e)
    if (!e.ray.intersectPlane(desk, hit)) return
    const m = machine.current
    m.press = { x: e.clientX, y: e.clientY, started: false, grabX: m.pos.x.value - hit.x, grabZ: m.pos.z.value - hit.z, hist: [{ t: performance.now(), x: m.pos.x.value, z: m.pos.z.value }] }
  }
  const machineMove = (e: ThreeEvent<PointerEvent>) => {
    const m = machine.current
    const press = m.press
    if (!press) return
    if (!press.started) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8) return
      press.started = true
      document.body.style.cursor = 'grabbing'
    }
    if (!e.ray.intersectPlane(desk, hit)) return
    const b = layout.bounds
    const x = rubber(hit.x + press.grabX, b.x[0], b.x[1])
    const z = rubber(hit.z + press.grabZ, b.z[0], b.z[1])
    const { vx, vz } = track(press, x, z)
    m.pos.x.value = m.pos.x.target = x
    m.pos.z.value = m.pos.z.target = z
    m.pos.x.velocity = vx
    m.pos.z.velocity = vz
    invalidate()
  }
  const machineUp = (e: ThreeEvent<PointerEvent>) => {
    const m = machine.current
    const press = m.press
    m.press = null
    release(e)
    document.body.style.cursor = ''
    if (!press?.started) return
    m.pos.x.target = m.pos.x.value + project(m.pos.x.velocity, 0.985)
    m.pos.z.target = m.pos.z.value + project(m.pos.z.velocity, 0.985)
    invalidate()
  }

  return (
    <>
      <group ref={machineGroup} onPointerDown={machineDown} onPointerMove={machineMove} onPointerUp={machineUp}>
        <Machine
          gltf={gltf}
          lcd={p.lcd}
          bpm={p.bpm}
          playing={p.playing}
          onPlay={() => cb.current.onTogglePlay()}
          onEject={() => cb.current.onEject()}
          onShuffle={() => cb.current.onShuffle()}
          onRecord={() => cb.current.onRecord()}
          onBpm={(v) => cb.current.onBpm(v)}
          registerAnim={(f) => {
            partsAnim.current = f
          }}
        />
      </group>
      <Tray pos={layout.tray.pos} width={layout.tray.w} depth={layout.tray.d} slots={layout.slots} label={layout.tray.label} />
      {p.discs.map((d, i) => (
        <group
          key={d.uid}
          ref={(g) => {
            if (g) discGroups.current.set(d.uid, g)
          }}
          onPointerDown={discDown(d.uid, i)}
          onPointerMove={discMove(d.uid, i)}
          onPointerUp={discUp(d.uid, i)}
          onPointerOver={(e) => {
            e.stopPropagation()
            hoveredDisc.current = d.uid
            if (!rt(d.uid, i).press) document.body.style.cursor = 'grab'
            const how = d.uid === p.inserted ? 'Playing now' : 'Drag into the machine to play'
            tipAt(`“${d.name}” · ${how} · press Delete to remove`, e.nativeEvent.clientX, e.nativeEvent.clientY)
          }}
          onPointerOut={() => {
            if (hoveredDisc.current === d.uid) hoveredDisc.current = null
            if (!rt(d.uid, i).press) document.body.style.cursor = ''
            tipAt(null)
          }}
        >
          <Disc info={d} />
        </group>
      ))}
    </>
  )
}

// ---------------------------------------------------------------- the disc tray

const TRAY_MAT = {
  frame: new THREE.MeshPhysicalMaterial({ color: '#b8babe', metalness: 0.72, roughness: 0.48, roughnessMap: GRAIN, bumpMap: GRAIN, bumpScale: 0.2, envMapIntensity: 1.1 }),
  bed: new THREE.MeshStandardMaterial({ color: '#d9d9d6', roughness: 0.85 }),
}

/** A shallow aluminium tray with an engraved, numbered ring for each disc. */
function Tray({ pos, width, depth, slots, label }: { pos: THREE.Vector3; width: number; depth: number; slots: THREE.Vector3[]; label: string }) {
  const bedTex = useMemo(
    () =>
      canvasTex(1536, Math.round((1536 * depth) / width), (g) => {
        const W = g.canvas.width
        const H = g.canvas.height
        const k = W / width // px per unit
        g.fillStyle = '#e1e1de'
        g.fillRect(0, 0, W, H)
        slots.forEach((sl, i) => {
          const cx = (sl.x - pos.x + width / 2) * k
          const cy = (sl.z - pos.z + depth / 2) * k
          const r = R_OUT * SLOT_SCALE * k
          g.strokeStyle = 'rgba(0,0,0,0.22)'
          g.lineWidth = 3
          g.beginPath()
          g.arc(cx, cy, r * 1.04, 0, Math.PI * 2)
          g.stroke()
          g.fillStyle = 'rgba(0,0,0,0.12)'
          g.beginPath()
          g.arc(cx, cy, R_HOLE * SLOT_SCALE * k * 1.6, 0, Math.PI * 2)
          g.fill()
          g.fillStyle = '#6b6b67'
          g.font = `500 ${0.13 * k}px "IBM Plex Mono", ui-monospace, monospace`
          g.textAlign = 'left'
          g.fillText(String(i + 1).padStart(2, '0'), cx - r, cy - r * 0.86)
        })
        g.fillStyle = '#6b6b67'
        g.font = `500 ${0.11 * k}px "IBM Plex Mono", ui-monospace, monospace`
        g.textAlign = 'right'
        g.fillText(label, W - 0.12 * k, H - 0.08 * k)
      }),
    [width, depth, slots, pos, label],
  )
  useEffect(() => () => bedTex.dispose(), [bedTex])
  return (
    <group position={[pos.x, 0, pos.z]}>
      <mesh position-y={0.03} material={TRAY_MAT.frame}>
        <boxGeometry args={[width + 0.24, 0.06, depth + 0.24]} />
      </mesh>
      <mesh position-y={0.0605} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial map={bedTex} roughness={0.85} />
      </mesh>
    </group>
  )
}

// ---------------------------------------------------------------- the machine (Blender model)

type GLTFModel = { scene: THREE.Group }
type Interactive = 'key_rec' | 'key_play' | 'key_eject' | 'btn_shuf' | 'btn_b'
const GLYPH_FOR: Partial<Record<Interactive, THREE.Texture>> = { key_rec: GLYPHS.rec, key_play: GLYPHS.play, key_eject: GLYPHS.eject, btn_shuf: GLYPHS.shuf }

/** Black OLED with white type, like the reference's display. */
function drawOled(c: HTMLCanvasElement, a: string, b: string, live: boolean) {
  const g = c.getContext('2d')!
  g.fillStyle = '#050505'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#f4f4f0'
  g.font = `600 ${c.height * 0.24}px "IBM Plex Mono", ui-monospace, monospace`
  g.textBaseline = 'middle'
  const room = c.width - c.height * 0.55 // long lines squeeze to fit, clear of the live dot
  g.fillText(a, c.height * 0.3, c.height * 0.36, room)
  g.font = `500 ${c.height * 0.17}px "IBM Plex Mono", ui-monospace, monospace`
  g.fillStyle = '#9a9a96'
  g.fillText(b, c.height * 0.3, c.height * 0.7, room)
  if (live) {
    g.fillStyle = '#ff5a1f'
    g.beginPath()
    g.arc(c.width - c.height * 0.16, c.height * 0.72, c.height * 0.05, 0, Math.PI * 2)
    g.fill()
  }
}

function Machine({
  gltf,
  lcd,
  bpm,
  playing,
  onPlay,
  onEject,
  onShuffle,
  onRecord,
  onBpm,
  registerAnim,
}: {
  gltf: GLTFModel
  lcd: [string, string]
  bpm: number
  playing: boolean
  onPlay: () => void
  onEject: () => void
  onShuffle: () => void
  onRecord: () => void
  onBpm: (v: number) => void
  registerAnim: (f: (dt: number) => boolean) => void
}) {
  const { invalidate } = useThree()
  const ao = useTexture(AO)

  // OLED texture (glTF UVs: no flip)
  const oled = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = 640
    c.height = 352
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    t.flipY = false
    const mat = new THREE.MeshPhysicalMaterial({ color: '#000', emissive: new THREE.Color('#ffffff'), emissiveMap: t, emissiveIntensity: 1, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.18 })
    return { c, t, mat }
  }, [])
  useEffect(() => {
    drawOled(oled.c, lcd[0], lcd[1], playing)
    oled.t.needsUpdate = true
    invalidate()
  }, [lcd, playing, oled, invalidate])

  // Clone the model, assign materials, find the moving parts.
  const { scene, parts, knob, knobBase } = useMemo(() => {
    ao.flipY = false
    ao.channel = 0
    const body = MAT.body.clone()
    body.aoMap = ao
    body.aoMapIntensity = 0.8
    const scene = gltf.scene.clone(true)
    const parts = new Map<Interactive, THREE.Object3D>()
    scene.traverse((o: THREE.Object3D) => {
      if (!(o instanceof THREE.Mesh)) return
      const n = o.name
      o.material =
        n === 'body' ? body : n === 'screen' ? oled.mat : n === 'led' ? MAT.led : n === 'spindle' || n === 'pin' ? MAT.steel : MAT.part
      if (n in GLYPH_FOR) parts.set(n as Interactive, o)
    })
    const knob = scene.getObjectByName('knob')!
    return { scene, parts, knob, knobBase: knob.rotation.clone() }
  }, [gltf, ao, oled])

  // printed glyphs on the keys and the model name on the body
  const decals = useMemo(() => {
    const out: { key: string; parent: THREE.Object3D; pos: THREE.Vector3; size: number; tex: THREE.Texture }[] = []
    parts.forEach((o, n) => {
      const tex = GLYPH_FOR[n]
      if (!tex) return
      const box = new THREE.Box3().setFromObject(o)
      const top = box.max.y - o.position.y + 0.0015
      out.push({ key: n, parent: o, pos: new THREE.Vector3(0, top, 0), size: n.startsWith('btn') ? 0.2 : 0.42, tex })
    })
    return out
  }, [parts])

  // ----- keys travel down on press, spring back on release
  const keySpr = useRef(new Map<Interactive, { s: Spring; y0: number }>())
  const spr = (k: Interactive) => {
    let s = keySpr.current.get(k)
    if (!s) keySpr.current.set(k, (s = { s: new Spring(0, 0.1, 1), y0: parts.get(k)!.position.y }))
    return s.s
  }
  useEffect(() => {
    registerAnim((dt) => {
      let moving = false
      keySpr.current.forEach((v, k) => {
        v.s.step(dt)
        parts.get(k)?.position.setY(v.y0 + v.s.value)
        if (!v.s.settled(0.0005)) moving = true
      })
      return moving
    })
  }, [registerAnim, parts])

  const actionFor: Record<Interactive, () => void> = { key_rec: onRecord, key_play: onPlay, key_eject: onEject, btn_shuf: onShuffle, btn_b: () => {} }
  const pressed = useRef<Interactive | null>(null)
  const partOf = (o: THREE.Object3D | null): Interactive | null => {
    for (let x = o; x; x = x.parent) if (parts.has(x.name as Interactive)) return x.name as Interactive
    return null
  }

  // ----- knob: drag up/down to change tempo; it rotates on its own axis
  const knobPress = useRef<{ y: number; bpm: number } | null>(null)
  useEffect(() => {
    knob.rotation.copy(knobBase)
    knob.rotateY(((bpm - 60) / 80) * Math.PI * 2.5) // the axis runs along the knob
    invalidate()
  }, [bpm, knob, knobBase, invalidate])

  return (
    <group
      onPointerDown={(e) => {
        const k = partOf(e.object)
        if (k) {
          e.stopPropagation()
          pressed.current = k
          spr(k).target = -0.022 // feedback on press, not on release
          invalidate()
          return
        }
        if (partOfKnob(e.object, knob)) {
          e.stopPropagation()
          ;(e.target as unknown as { setPointerCapture?: (id: number) => void }).setPointerCapture?.(e.pointerId)
          knobPress.current = { y: e.clientY, bpm }
        }
      }}
      onPointerMove={(e) => {
        if (!knobPress.current) return
        e.stopPropagation()
        const v = Math.round(clamp(knobPress.current.bpm + (knobPress.current.y - e.clientY) * 0.35, 60, 140))
        if (v !== bpm) onBpm(v)
      }}
      onPointerUp={(e) => {
        if (knobPress.current) {
          e.stopPropagation()
          knobPress.current = null
          ;(e.target as unknown as { releasePointerCapture?: (id: number) => void }).releasePointerCapture?.(e.pointerId)
          return
        }
        const k = pressed.current
        if (!k) return
        e.stopPropagation()
        pressed.current = null
        spr(k).target = 0
        if (partOf(e.object) === k) actionFor[k]()
        invalidate()
      }}
      onPointerOut={() => {
        if (pressed.current) {
          spr(pressed.current).target = 0
          pressed.current = null
          invalidate()
        }
        document.body.style.cursor = ''
        tipAt(null)
      }}
      onPointerOver={(e) => {
        const k = partOf(e.object)
        document.body.style.cursor = k ? 'pointer' : partOfKnob(e.object, knob) ? 'ns-resize' : 'grab'
        const text = k ? MACHINE_TIPS[k] : partOfKnob(e.object, knob) ? 'Tempo: drag up or down to speed up or slow down' : null
        tipAt(text, e.nativeEvent.clientX, e.nativeEvent.clientY)
      }}
    >
      <primitive object={scene} />
      {decals.map((d) => (
        <primitive key={d.key} object={d.parent}>
          <mesh geometry={GEO.glyph} position={d.pos} rotation-x={-Math.PI / 2} scale={d.size}>
            <meshBasicMaterial map={d.tex} transparent depthWrite={false} toneMapped={false} />
          </mesh>
        </primitive>
      ))}
      {/* printed model name, top-left of the face */}
      <mesh position={[-0.72, 0.6015, -1.78]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[1.2, 0.3]} />
        <meshStandardMaterial map={PRINT} transparent roughness={0.6} />
      </mesh>
    </group>
  )
}

const MACHINE_TIPS: Record<Interactive, string | null> = {
  key_rec: 'Record: hum a tune to make a new disc',
  key_play: 'Play or stop the disc in the machine',
  key_eject: 'Eject: put the disc back in the tray',
  btn_shuf: 'Shuffle: try a different drum groove',
  btn_b: null,
}

const partOfKnob = (o: THREE.Object3D | null, knob: THREE.Object3D) => {
  for (let x = o; x; x = x.parent) if (x === knob || x.name === 'knob_neck') return true
  return false
}

// ---------------------------------------------------------------- a disc

function Disc({ info }: { info: LabelInfo }) {
  const { invalidate } = useThree()
  // a custom cover drawn in the Crate replaces the printed style
  const [art, setArt] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    if (!info.art) return setArt(null)
    const img = new Image()
    img.onload = () => setArt(img)
    img.src = info.art
  }, [info.art])
  const { tex, mat } = useMemo(() => {
    let source: HTMLCanvasElement = drawLabel(info)
    if (art) {
      source = document.createElement('canvas')
      source.width = source.height = 1024
      source.getContext('2d')!.drawImage(art, 0, 0, 1024, 1024)
    }
    const t = new THREE.CanvasTexture(source)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 4
    // printed label: satin paper under a thin lacquer
    return { tex: t, mat: new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.62, clearcoat: 0.15, clearcoatRoughness: 0.35, envMapIntensity: 0.45 }) }
  }, [info, art])
  useEffect(() => {
    invalidate()
    return () => {
      tex.dispose()
      mat.dispose()
    }
  }, [tex, mat, invalidate])
  const up = THICK / 2 + 0.001
  return (
    <group>
      {/* label side */}
      <mesh geometry={GEO.label} material={mat} rotation-x={-Math.PI / 2} position-y={up} />
      <mesh geometry={GEO.mirror} material={MAT.mirror} rotation-x={-Math.PI / 2} position-y={up} />
      <mesh geometry={GEO.mirror} material={DIFFRACTION} rotation-x={-Math.PI / 2} position-y={up + 0.0008} />
      <mesh geometry={GEO.hub} material={MAT.clear} rotation-x={-Math.PI / 2} position-y={up} />
      <mesh geometry={GEO.stack} material={MAT.stack} rotation-x={-Math.PI / 2} position-y={up} />
      <mesh geometry={GEO.lip} material={MAT.clear} rotation-x={-Math.PI / 2} position-y={up} />
      {/* data side: the mirror and its diffraction rainbow (seen when the disc tilts) */}
      <mesh geometry={GEO.data} material={MAT.mirror} rotation-x={Math.PI / 2} position-y={-THICK / 2} />
      <mesh geometry={GEO.data} material={DIFFRACTION} rotation-x={Math.PI / 2} position-y={-THICK / 2 - 0.0008} />
      <mesh geometry={GEO.hub} material={MAT.clear} rotation-x={Math.PI / 2} position-y={-THICK / 2} />
      <mesh geometry={GEO.edge} material={MAT.edge} />
    </group>
  )
}
