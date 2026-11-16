import { Component, type ReactNode } from 'react'

/** True when the browser can create a WebGL context (some devices and headless browsers can't). */
export function canUseWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

/**
 * Renders decorative children, and renders nothing if they throw.
 * Decoration must never be able to take the app down with it.
 */
export class SafeDecor extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.warn('Decorative background disabled:', error)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}
