const MAX_DECODE_QUEUE = 8
const TARGET_LATENCY_S = 0.04
const MAX_LATENCY_S = 0.25
const OPUS_FRAME_DURATION_US = 20000

export const AUDIO_FRAME_KIND = 3

interface AudioHeader {
  codec: string
  sampleRate: number
  channels: number
}

export interface AudioPlayer {
  unlock: () => void
  configure: (headerJson: string) => void
  receive: (data: Uint8Array) => void
  mute: () => void
  close: () => void
}

export function supportsOpusAudio(): boolean {
  return typeof AudioDecoder === 'function' &&
    typeof EncodedAudioChunk === 'function' &&
    typeof AudioContext === 'function'
}

function parseHeader(headerJson: string): AudioHeader | null {
  try {
    const parsed = JSON.parse(headerJson) as Partial<AudioHeader>
    if (parsed.codec !== 'opus' ||
        typeof parsed.sampleRate !== 'number' || parsed.sampleRate <= 0 ||
        typeof parsed.channels !== 'number' || parsed.channels <= 0) {
      return null
    }
    return {codec: parsed.codec, sampleRate: parsed.sampleRate, channels: parsed.channels}
  }
  catch {
    return null
  }
}

function copyAudioDataToBuffer(audioData: AudioData, ctx: AudioContext): AudioBuffer {
  const channels = audioData.numberOfChannels
  const frames = audioData.numberOfFrames
  const buffer = ctx.createBuffer(channels, frames, audioData.sampleRate)
  if (!audioData.format || audioData.format.endsWith('-planar')) {
    for (let ch = 0; ch < channels; ch++) {
      audioData.copyTo(buffer.getChannelData(ch), {planeIndex: ch, format: 'f32-planar'})
    }
  }
  else {
    const interleaved = new Float32Array(frames * channels)
    audioData.copyTo(interleaved, {planeIndex: 0, format: 'f32'})
    for (let ch = 0; ch < channels; ch++) {
      const channelData = buffer.getChannelData(ch)
      for (let i = 0; i < frames; i++) {
        channelData[i] = interleaved[i * channels + ch]!
      }
    }
  }
  return buffer
}

export function createAudioPlayer(onError?: () => void): AudioPlayer {
  let ctx: AudioContext | null = null
  let gain: GainNode | null = null
  let decoder: AudioDecoder | null = null
  let config: AudioHeader | null = null
  let nextPlayTime = 0
  let timestamp = 0
  let active = false
  let closed = false
  const sources = new Set<AudioBufferSourceNode>()

  function stopSources() {
    for (const source of sources) {
      try {
        source.stop()
        source.disconnect()
      }
      catch {
        // Ignore sources that already ended.
      }
    }
    sources.clear()
    nextPlayTime = 0
  }

  function closeDecoder() {
    const current = decoder
    decoder = null
    if (current && current.state !== 'closed') {
      try {
        current.close()
      }
      catch {
        // Ignore close errors.
      }
    }
  }

  function closeContext() {
    stopSources()
    gain?.disconnect()
    gain = null
    const current = ctx
    ctx = null
    if (current && current.state !== 'closed') {
      current.close().catch(() => undefined)
    }
  }

  function handleOutput(audioData: AudioData) {
    try {
      if (!active || closed || !ctx || !gain) {
        return
      }
      const now = ctx.currentTime
      if (nextPlayTime - now > MAX_LATENCY_S) {
        return
      }
      const buffer = copyAudioDataToBuffer(audioData, ctx)
      if (nextPlayTime < now) {
        nextPlayTime = now + TARGET_LATENCY_S
      }
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(gain)
      sources.add(source)
      source.onended = () => {
        sources.delete(source)
        source.disconnect()
      }
      source.start(nextPlayTime)
      nextPlayTime += buffer.duration
    }
    catch {
      mute()
      onError?.()
    }
    finally {
      audioData.close()
    }
  }

  function ensureDecoder() {
    if (!active || closed || !config || !ctx || !supportsOpusAudio()) {
      return
    }
    if (decoder && decoder.state === 'configured') {
      return
    }
    closeDecoder()
    timestamp = 0
    const next = new AudioDecoder({
      output: handleOutput
    , error: () => {
        if (decoder === next) {
          closeDecoder()
          onError?.()
        }
      }
    })
    try {
      next.configure({
        codec: config.codec
      , sampleRate: config.sampleRate
      , numberOfChannels: config.channels
      })
      decoder = next
    }
    catch {
      if (next.state !== 'closed') {
        next.close()
      }
      onError?.()
    }
  }

  function unlock() {
    if (closed || !supportsOpusAudio()) {
      return
    }
    active = true
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioContext({latencyHint: 'interactive'})
      gain = ctx.createGain()
      gain.connect(ctx.destination)
      nextPlayTime = 0
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined)
    }
    ensureDecoder()
  }

  function configure(headerJson: string) {
    if (closed) {
      return
    }
    const parsed = parseHeader(headerJson)
    if (!parsed) {
      return
    }
    const changed = !config ||
      config.codec !== parsed.codec ||
      config.sampleRate !== parsed.sampleRate ||
      config.channels !== parsed.channels
    config = parsed
    if (changed) {
      closeDecoder()
      stopSources()
    }
    ensureDecoder()
  }

  function receive(data: Uint8Array) {
    if (!active || closed || data.byteLength === 0) {
      return
    }
    if (!decoder || decoder.state !== 'configured') {
      ensureDecoder()
      if (!decoder || decoder.state !== 'configured') {
        return
      }
    }
    if (decoder.decodeQueueSize >= MAX_DECODE_QUEUE) {
      return
    }
    try {
      decoder.decode(new EncodedAudioChunk({
        type: 'key'
      , timestamp
      , data
      }))
      timestamp += OPUS_FRAME_DURATION_US
    }
    catch {
      closeDecoder()
      onError?.()
    }
  }

  function mute() {
    active = false
    closeDecoder()
    closeContext()
  }

  function close() {
    closed = true
    active = false
    config = null
    closeDecoder()
    closeContext()
  }

  return {unlock, configure, receive, mute, close}
}
