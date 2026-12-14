const MAX_BUFFERED = 1024 * 1024
const MAX_IN_FLIGHT = 3
const MAX_AUDIO_IN_FLIGHT = 6
// Periodic keys come only every 10 s (scrcpy default), so a viewer that
// dropped frames asks for one once the link has drained.
const KEY_CHECK_DELAY = 2500

export const AUDIO_FRAME_KIND = 3

export type H264ViewerIo = {
  send(data: string | Buffer): Promise<void>
  bufferedAmount(): number
  requestKeyframe(): void
}

export type H264FrameKind = 0 | 1 | 2

// Wire format: text `h264 <json>`, `audio <json>`, `audio unavailable`;
// binary [kind][payload], kind 0 = video key, 1 = video delta,
// 2 = video key after discontinuity (browser resets decoder), 3 = Opus audio.
export function createH264Viewer(io: H264ViewerIo) {
  let waitingForKey = true
  let inFlight = 0
  let audioInFlight = 0
  let wantsAudio = false
  let keyCheck: ReturnType<typeof setTimeout> | null = null

  function send(data: string | Buffer) {
    inFlight++
    const settled = () => {
      inFlight--
    }
    try {
      io.send(data).then(settled, settled)
    }
    catch {
      settled()
    }
  }

  function sendAudio(data: Buffer) {
    audioInFlight++
    const settled = () => {
      audioInFlight--
    }
    try {
      io.send(data).then(settled, settled)
    }
    catch {
      settled()
    }
  }

  function congested() {
    return io.bufferedAmount() > MAX_BUFFERED || inFlight > MAX_IN_FLIGHT
  }

  function clearKeyCheck() {
    if (keyCheck) {
      clearTimeout(keyCheck)
      keyCheck = null
    }
  }

  // After a backpressure drop the viewer waits for the next key. Ask for one
  // only if none came and the link has drained; while it is still congested
  // check again later, so a request never adds to a full link.
  function scheduleKeyCheck() {
    if (keyCheck) {
      return
    }
    keyCheck = setTimeout(() => {
      keyCheck = null
      if (!waitingForKey) {
        return
      }
      if (congested()) {
        scheduleKeyCheck()
        return
      }
      io.requestKeyframe()
    }, KEY_CHECK_DELAY)
  }

  io.requestKeyframe()

  return {
    header(json: string) {
      waitingForKey = true
      send(`h264 ${json}`)
    }
    , frame(kind: H264FrameKind, data: Buffer) {
      if (waitingForKey && kind === 1) {
        return
      }
      if ((inFlight > 0 && io.bufferedAmount() > MAX_BUFFERED) || inFlight > MAX_IN_FLIGHT) {
        waitingForKey = true
        scheduleKeyCheck()
        return
      }
      const sendKind = waitingForKey ? 2 : kind
      waitingForKey = false
      clearKeyCheck()
      send(Buffer.concat([Buffer.from([sendKind]), data]))
    }
    , audioHeader(json: string) {
      send(`audio ${json}`)
    }
    , audioUnavailable() {
      send('audio unavailable')
    }
    , setAudio(enabled: boolean) {
      wantsAudio = enabled
    }
    , audioFrame(data: Buffer) {
      if (!wantsAudio) {
        return
      }
      if ((audioInFlight > 0 && io.bufferedAmount() > MAX_BUFFERED) ||
          audioInFlight > MAX_AUDIO_IN_FLIGHT) {
        return
      }
      sendAudio(Buffer.concat([Buffer.from([AUDIO_FRAME_KIND]), data]))
    }
    , reset() {
      waitingForKey = true
      clearKeyCheck()
    }
    // the viewer left: nothing may fire for it any more
    , dispose() {
      clearKeyCheck()
    }
  }
}
