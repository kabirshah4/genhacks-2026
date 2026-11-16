// Small DSP helpers: resampling, RMS, FFT.

/** Resample with a box low-pass + linear interpolation. Good enough for voice analysis. */
export function resample(x: Float32Array, srIn: number, srOut: number): Float32Array {
  if (srIn === srOut) return x
  const ratio = srIn / srOut
  // crude anti-alias: moving average over ~ratio samples when downsampling
  let src = x
  if (ratio > 1) {
    const k = Math.max(1, Math.round(ratio))
    src = new Float32Array(x.length)
    let acc = 0
    for (let i = 0; i < x.length; i++) {
      acc += x[i]
      if (i >= k) acc -= x[i - k]
      src[i] = acc / Math.min(i + 1, k)
    }
  }
  const n = Math.floor(x.length / ratio)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = i * ratio
    const i0 = Math.floor(p)
    const i1 = Math.min(i0 + 1, src.length - 1)
    const f = p - i0
    out[i] = src[i0] * (1 - f) + src[i1] * f
  }
  return out
}

export function rms(x: Float32Array, start: number, len: number): number {
  let s = 0
  const end = Math.min(x.length, start + len)
  for (let i = start; i < end; i++) s += x[i] * x[i]
  return Math.sqrt(s / Math.max(1, end - start))
}

/** In-place iterative radix-2 FFT. re/im length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
        re[i + k + len / 2] = re[i + k] - ar
        im[i + k + len / 2] = im[i + k] - ai
        re[i + k] += ar
        im[i + k] += ai
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

/** Magnitude spectrum of a Hann-windowed segment starting at `start`. */
export function magnitudeSpectrum(x: Float32Array, start: number, size: number): Float64Array {
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const v = start + i < x.length ? x[start + i] : 0
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)))
  }
  fft(re, im)
  const mag = new Float64Array(size / 2)
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i])
  return mag
}

export const median = (arr: number[]): number => {
  const s = [...arr].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export const freqToMidi = (f: number) => 69 + 12 * Math.log2(f / 440)
export const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12)
