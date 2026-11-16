// Apple-style springs: parameterised by response (seconds) and damping ratio
// (1 = critically damped, < 1 = bounce). Always animate from the current value
// and keep velocity, so any motion can be grabbed and redirected mid-flight.

export class Spring {
  value: number
  velocity = 0
  target: number
  private k = 0
  private c = 0

  constructor(value: number, response = 0.35, damping = 1) {
    this.value = value
    this.target = value
    this.configure(response, damping)
  }

  configure(response: number, damping = 1) {
    this.k = (2 * Math.PI / response) ** 2
    this.c = (4 * Math.PI * damping) / response
    return this
  }

  step(dt: number): number {
    let t = Math.min(dt, 0.1) // don't explode after a backgrounded tab
    while (t > 0) {
      const h = Math.min(t, 1 / 240)
      const a = -this.k * (this.value - this.target) - this.c * this.velocity
      this.velocity += a * h
      this.value += this.velocity * h
      t -= h
    }
    return this.value
  }

  settled(eps = 0.004) {
    return Math.abs(this.value - this.target) < eps && Math.abs(this.velocity) < eps * 20
  }
}

export class Spring3 {
  x: Spring
  y: Spring
  z: Spring
  constructor(v: [number, number, number], response = 0.35, damping = 1) {
    this.x = new Spring(v[0], response, damping)
    this.y = new Spring(v[1], response, damping)
    this.z = new Spring(v[2], response, damping)
  }
  // Independent X/Y/Z springs, so mixed velocities don't desync (Apple's 2D advice).
  configure(response: number, damping = 1) {
    this.x.configure(response, damping)
    this.y.configure(response, damping)
    this.z.configure(response, damping)
  }
  target(v: [number, number, number]) {
    this.x.target = v[0]
    this.y.target = v[1]
    this.z.target = v[2]
  }
  step(dt: number) {
    this.x.step(dt)
    this.y.step(dt)
    this.z.step(dt)
  }
  settled(eps?: number) {
    return this.x.settled(eps) && this.y.settled(eps) && this.z.settled(eps)
  }
}

/** Where a flick would come to rest (Apple's projection, the scroll-deceleration form). */
export function project(velocityPerSecond: number, decelerationRate = 0.998): number {
  return ((velocityPerSecond / 1000) * decelerationRate) / (1 - decelerationRate)
}
