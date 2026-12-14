import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createAudioPlayer, supportsOpusAudio} from './screen-audio'

describe('screen-audio', () => {
  let decoders: Array<{
    output: (data: AudioData) => void
    error: (err: Error) => void
    state: string
    decodeQueueSize: number
    configured: AudioDecoderConfig | null
    decoded: Array<{type: string; timestamp: number; data: Uint8Array}>
    closed: boolean
  }>
  let contexts: Array<{
    state: string
    currentTime: number
    resumed: boolean
    closed: boolean
    sources: Array<{startedAt: number | null; stopped: boolean}>
  }>

  beforeEach(() => {
    decoders = []
    contexts = []

    class FakeEncodedAudioChunk {
      type: string
      timestamp: number
      data: Uint8Array
      constructor(init: {type: string; timestamp: number; data: Uint8Array}) {
        this.type = init.type
        this.timestamp = init.timestamp
        this.data = init.data
      }
    }

    class FakeAudioDecoder {
      state = 'unconfigured'
      decodeQueueSize = 0
      configured: AudioDecoderConfig | null = null
      decoded: Array<{type: string; timestamp: number; data: Uint8Array}> = []
      closed = false
      output: (data: AudioData) => void
      error: (err: Error) => void
      constructor(init: {output: (data: AudioData) => void; error: (err: Error) => void}) {
        this.output = init.output
        this.error = init.error
        decoders.push(this)
      }
      configure(config: AudioDecoderConfig) {
        this.configured = config
        this.state = 'configured'
      }
      decode(chunk: FakeEncodedAudioChunk) {
        this.decoded.push({type: chunk.type, timestamp: chunk.timestamp, data: chunk.data})
      }
      close() {
        this.state = 'closed'
        this.closed = true
      }
    }

    class FakeAudioContext {
      state = 'suspended'
      currentTime = 1.0
      resumed = false
      closed = false
      destination = {}
      sources: Array<{startedAt: number | null; stopped: boolean}> = []
      constructor() {
        contexts.push(this)
      }
      resume() {
        this.resumed = true
        this.state = 'running'
        return Promise.resolve()
      }
      close() {
        this.closed = true
        this.state = 'closed'
        return Promise.resolve()
      }
      createGain() {
        return {connect: vi.fn(), disconnect: vi.fn()}
      }
      createBuffer(channels: number, frames: number, sampleRate: number) {
        const data = Array.from({length: channels}, () => new Float32Array(frames))
        return {
          duration: frames / sampleRate
        , getChannelData: (ch: number) => data[ch]!
        }
      }
      createBufferSource() {
        const entry = {startedAt: null as number | null, stopped: false}
        this.sources.push(entry)
        return {
          buffer: null as unknown
        , onended: null as (() => void) | null
        , connect: vi.fn()
        , disconnect: vi.fn()
        , start: (when: number) => {
            entry.startedAt = when
          }
        , stop: () => {
            entry.stopped = true
          }
        }
      }
    }

    vi.stubGlobal('AudioDecoder', FakeAudioDecoder)
    vi.stubGlobal('EncodedAudioChunk', FakeEncodedAudioChunk)
    vi.stubGlobal('AudioContext', FakeAudioContext)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('detects WebCodecs audio support', () => {
    expect(supportsOpusAudio()).toBe(true)
    vi.stubGlobal('AudioDecoder', undefined)
    expect(supportsOpusAudio()).toBe(false)
  })

  it('unlocks AudioContext, decodes Opus packets, schedules playback, and stops on mute', () => {
    const player = createAudioPlayer()
    player.configure(JSON.stringify({codec: 'opus', sampleRate: 48000, channels: 2}))
    // Not unlocked yet: no AudioContext or decoder created.
    expect(contexts).toHaveLength(0)
    expect(decoders).toHaveLength(0)

    player.unlock()
    expect(contexts).toHaveLength(1)
    expect(contexts[0]!.resumed).toBe(true)
    expect(decoders).toHaveLength(1)
    expect(decoders[0]!.configured).toEqual({
      codec: 'opus', sampleRate: 48000, numberOfChannels: 2
    })

    const opus = new Uint8Array([0xfc, 1, 2, 3])
    player.receive(opus)
    expect(decoders[0]!.decoded).toHaveLength(1)
    expect(decoders[0]!.decoded[0]!.type).toBe('key')

    const closedData = vi.fn()
    decoders[0]!.output({
      numberOfChannels: 2
    , numberOfFrames: 960
    , sampleRate: 48000
    , format: 'f32-planar'
    , copyTo: vi.fn()
    , close: closedData
    } as unknown as AudioData)

    expect(closedData).toHaveBeenCalledOnce()
    expect(contexts[0]!.sources).toHaveLength(1)
    expect(contexts[0]!.sources[0]!.startedAt).toBeCloseTo(1.04, 5)

    player.mute()
    expect(contexts[0]!.sources[0]!.stopped).toBe(true)
    expect(decoders[0]!.closed).toBe(true)
    expect(contexts[0]!.closed).toBe(true)
  })
})
