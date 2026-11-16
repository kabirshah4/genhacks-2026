// One AudioSession for the whole app (mic permission and the audio clock are shared by every tab).

import { AudioSession } from './session.ts'

let session: Promise<AudioSession> | null = null
export const getSession = () => (session ??= AudioSession.create())
