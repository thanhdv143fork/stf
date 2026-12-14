import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Control} from '@/core/control'
import type {Device} from '@/core/devices/types'
import {AuthProviders} from '@/ui/AuthProviders'
import type {FoldablePostureMode} from '../../../../../../lib/types/android-display'
import type {Ref} from 'react'
import type {AndroidDisplayState, FoldSwitchScreen} from '../screen/screen-stream'
import DeviceControlPanel from './DeviceControlPanel'

const {stream, notifyFailure} = vi.hoisted(() => ({
  stream: {
    publish: null as ((state: AndroidDisplayState | null) => void) | null
  , ready: null as ((revision: string | null) => void) | null
  , audioAvailable: null as ((available: boolean) => void) | null
  , setAudioEnabled: vi.fn()
  , rotateViewBy: vi.fn()
  , setFillScreen: vi.fn()
  , prepare: vi.fn()
  , accept: vi.fn()
  , cancel: vi.fn()
  }
, notifyFailure: vi.fn()
}))

vi.mock('@/core/devices/store', () => ({useUserDevices: () => ({devices: []})}))
vi.mock('@/ui/notify', () => ({notifyFailure}))
vi.mock('../screen/DeviceScreen', async() => {
  const {useEffect, useImperativeHandle} = await import('react')
  function DeviceScreen({onAndroidDisplayChange, onAndroidInputReady, onAudioAvailable
    , foldSwitchRef, audioRef}: {
    onAndroidDisplayChange?: (state: AndroidDisplayState | null) => void
    onAndroidInputReady?: (revision: string | null) => void
    onAudioAvailable?: (available: boolean) => void
    foldSwitchRef?: Ref<FoldSwitchScreen>
    audioRef?: Ref<{
      setAudioEnabled: (enabled: boolean) => void
      rotateViewBy: (delta: number) => void
      setFillScreen: (fill: boolean) => void
    }>
  }) {
    useImperativeHandle(foldSwitchRef, () => ({
      prepareFoldSwitch: stream.prepare
    , acceptFoldSwitch: stream.accept
    , cancelFoldSwitch: stream.cancel
    }), [])
    useImperativeHandle(audioRef, () => ({
      setAudioEnabled: stream.setAudioEnabled
    , rotateViewBy: stream.rotateViewBy
    , setFillScreen: stream.setFillScreen
    }), [])
    useEffect(() => {
      stream.publish = onAndroidDisplayChange ?? null
      stream.ready = onAndroidInputReady ?? null
      stream.audioAvailable = onAudioAvailable ?? null
      return () => {
        stream.publish = null
        stream.ready = null
        stream.audioAvailable = null
      }
    }, [onAndroidDisplayChange, onAndroidInputReady, onAudioAvailable])
    return null
  }
  return {DeviceScreen}
})

const main = {id: 0, width: 1812, height: 2176, rotation: 0, revision: 'unfolded-frame'}
const cover = {id: 0, width: 904, height: 2316, rotation: 0, revision: 'folded-frame'}

function accepted(mode: FoldablePostureMode, revision: string) {
  return {body: {mode, revision}}
}

type PostureConfirmation = ReturnType<typeof accepted>

describe('Foldable posture controls', () => {
  const setFoldablePosture = vi.fn<(mode: FoldablePostureMode, revision: string) => Promise<PostureConfirmation>>()
  const rotate = vi.fn<(rotation: number) => void>()
  const keyPress = vi.fn<(key: string) => void>()
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn()
    }))
    setFoldablePosture.mockReset()
    rotate.mockReset()
    keyPress.mockReset()
    stream.setAudioEnabled.mockReset()
    stream.rotateViewBy.mockReset()
    stream.setFillScreen.mockReset()
    stream.prepare.mockReset().mockImplementation(() => {
      stream.ready?.(null)
      return true
    })
    stream.accept.mockReset()
    stream.cancel.mockReset()
    notifyFailure.mockReset()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async() => {
    await act(async() => root.unmount())
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function render(readOnly = false, platform = 'Android', standalone = false, mobile = false) {
    const owner = {email: 'operator@example.test'}
    const device: Device = {
      platform, serial: 'foldable', channel: 'foldable-channel', present: true, ready: true, status: 3
      , state: 'using', using: true, owner, group: {id: 'group', name: 'Group', owner}, display: main
      , enhancedName: 'Foldable', enhancedModel: 'Foldable', enhancedImage120: '', enhancedImage24: ''
      , enhancedStateAction: '', enhancedStatePassive: ''
    }
    const control = {readOnly, setFoldablePosture, rotate, keyPress} as unknown as Control
    await act(async() => root.render(<AuthProviders><MemoryRouter>
      <DeviceControlPanel device={device} control={control} standalone={standalone} mobile={mobile} />
    </MemoryRouter></AuthProviders>))
  }

  const postureGroup = () => host.querySelector('[role="group"][aria-label="Foldable posture"]')
  const postureButton = (label: string) =>
    Array.from(postureGroup()!.querySelectorAll('button')).find(button => button.textContent === label)!
  const toolbarButton = (label: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!

  async function publish(posture?: FoldablePostureMode, selected = main, ready = true) {
    await act(async() => {
      stream.publish!({selected, singleTouch: selected === cover, ...(posture ? {posture} : {})})
      if (ready) {
        stream.ready!(selected.revision)
      }
    })
  }

  it('puts advertised posture controls after rotation without a display picker', async() => {
    await render()
    const rotation = host.querySelector('button[aria-label="Rotate Right"]')
    expect(rotation).not.toBeNull()
    await publish()
    expect(postureGroup()).toBeNull()
    await publish('sensor')
    expect(rotation?.parentElement?.nextElementSibling).toBe(postureGroup())
    expect(postureButton('Fold').getAttribute('aria-pressed')).toBe('false')
    expect(postureButton('Unfold').getAttribute('aria-pressed')).toBe('false')
    expect(postureButton('Follow hinge').getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('[role="group"][aria-label="Display"]')).toBeNull()
    await act(async() => postureButton('Follow hinge').click())
    expect(setFoldablePosture).not.toHaveBeenCalled()

    await render(false, 'Android', true)
    await publish('sensor')
    expect(postureGroup()).toBeNull()

    await render(false, 'iOS')
    expect(postureGroup()).toBeNull()
  })

  it('locks the posture controls until the confirmed panel finishes drawing', async() => {
    let complete!: (result: PostureConfirmation) => void
    setFoldablePosture.mockImplementationOnce(() => new Promise(resolve => {
      complete = resolve
    }))
    await render()
    await publish('sensor')
    await act(async() => postureButton('Fold').click())
    expect(stream.prepare).toHaveBeenCalledExactlyOnceWith('folded')
    expect(setFoldablePosture).toHaveBeenCalledExactlyOnceWith('folded', main.revision)
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('true')
    expect(postureButton('Follow hinge').getAttribute('aria-pressed')).toBe('true')
    expect(postureButton('Fold').getAttribute('aria-pressed')).toBe('false')
    expect(postureButton('Fold').hasAttribute('data-pending')).toBe(true)
    expect(postureButton('Unfold').hasAttribute('data-pending')).toBe(false)
    expect(postureButton('Unfold').disabled).toBe(true)
    expect(toolbarButton('Landscape').disabled).toBe(true)
    expect(toolbarButton('Portrait').disabled).toBe(true)
    expect(toolbarButton('Rotate Left').disabled).toBe(false)
    expect(toolbarButton('Stop Using').disabled).toBe(false)
    await act(async() => complete(accepted('folded', cover.revision)))
    expect(stream.accept).toHaveBeenCalledExactlyOnceWith(cover.revision)
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('true')
    expect(postureButton('Unfold').disabled).toBe(true)

    await publish('folded', cover, false)
    expect(postureButton('Follow hinge').getAttribute('aria-pressed')).toBe('false')
    expect(postureButton('Fold').getAttribute('aria-pressed')).toBe('true')
    await act(async() => stream.ready!(main.revision))
    expect(postureButton('Unfold').disabled).toBe(true)
    await act(async() => stream.ready!(cover.revision))
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('false')
    expect(postureButton('Unfold').disabled).toBe(false)
    expect(toolbarButton('Landscape').disabled).toBe(false)
  })

  it('rotates from the streamed Foldable angle and waits for a matching frame', async() => {
    vi.useFakeTimers()
    await render()
    const landscape = {...main, rotation: 90, revision: 'landscape-frame'}
    await publish('sensor', landscape)
    expect(toolbarButton('Landscape').getAttribute('aria-pressed')).toBe('true')
    expect(toolbarButton('Portrait').getAttribute('aria-pressed')).toBe('false')
    await act(async() => toolbarButton('Portrait').click())
    expect(rotate).toHaveBeenLastCalledWith(0)

    expect(toolbarButton('Portrait').disabled).toBe(true)
    expect(toolbarButton('Landscape').disabled).toBe(true)
    expect(postureButton('Fold').disabled).toBe(true)
    await act(async() => toolbarButton('Landscape').click())
    expect(rotate).toHaveBeenCalledExactlyOnceWith(0)
    await act(async() => vi.advanceTimersByTimeAsync(400))
    expect(toolbarButton('Landscape').getAttribute('aria-pressed')).toBe('true')

    await publish('sensor', main, false)
    expect(toolbarButton('Landscape').disabled).toBe(true)
    await act(async() => stream.ready!(main.revision))
    expect(toolbarButton('Landscape').disabled).toBe(false)
    expect(toolbarButton('Portrait').getAttribute('aria-pressed')).toBe('true')

    await act(async() => stream.ready!(null))
    expect(toolbarButton('Landscape').disabled).toBe(true)
    expect(toolbarButton('Stop Using').disabled).toBe(false)
    await act(async() => stream.publish!(null))
    expect(toolbarButton('Landscape').disabled).toBe(true)
    await publish('sensor')
    expect(toolbarButton('Landscape').disabled).toBe(false)
  })

  it('keeps ordinary controls available when a revisioned screen cannot change posture', async() => {
    await render()
    expect(toolbarButton('Landscape').disabled).toBe(false)
    await act(async() => {
      stream.publish!({selected: main, singleTouch: false, projection: true})
      stream.ready!(main.revision)
    })
    expect(postureGroup()).toBeNull()
    expect(toolbarButton('Landscape').disabled).toBe(true)
    expect(toolbarButton('Stop Using').disabled).toBe(false)
    await act(async() => toolbarButton('Landscape').click())
    expect(rotate).not.toHaveBeenCalled()

    await publish('sensor')
    expect(postureGroup()).not.toBeNull()
    expect(toolbarButton('Landscape').disabled).toBe(false)
  })

  it('lets the operator retry a rotation when no new frame arrives', async() => {
    vi.useFakeTimers()
    await render()
    await publish('sensor')
    await act(async() => toolbarButton('Landscape').click())
    expect(rotate).toHaveBeenCalledExactlyOnceWith(90)
    expect(toolbarButton('Landscape').disabled).toBe(true)
    await act(async() => vi.advanceTimersByTimeAsync(5000))
    expect(toolbarButton('Landscape').disabled).toBe(false)
    await act(async() => toolbarButton('Landscape').click())
    expect(rotate).toHaveBeenCalledTimes(2)
  })

  it('finishes Follow hinge when a newer verified revision is ready', async() => {
    setFoldablePosture.mockResolvedValue(accepted('sensor', cover.revision))
    await render()
    await publish('folded', cover)
    await act(async() => postureButton('Follow hinge').click())
    expect(stream.prepare).toHaveBeenCalledExactlyOnceWith('sensor')
    expect(stream.accept).toHaveBeenCalledExactlyOnceWith(cover.revision)
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('true')

    await publish('sensor', main)
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('false')
    expect(postureButton('Follow hinge').getAttribute('aria-pressed')).toBe('true')
    expect(postureButton('Fold').disabled).toBe(false)
  })

  it('drops pending state on disconnect and ignores a stale transaction failure', async() => {
    let rejectOld!: (error: Error) => void
    let completeNew!: (result: PostureConfirmation) => void
    setFoldablePosture.mockImplementationOnce(() => new Promise((_, reject) => {
      rejectOld = reject
    })).mockImplementationOnce(() => new Promise(resolve => {
      completeNew = resolve
    }))
    await render()
    await publish('sensor')
    await act(async() => postureButton('Fold').click())
    expect(postureButton('Unfold').disabled).toBe(true)
    await act(async() => stream.publish!(null))
    expect(postureGroup()).toBeNull()

    await publish('sensor', cover)
    expect(postureButton('Unfold').disabled).toBe(false)
    await act(async() => postureButton('Unfold').click())
    expect(setFoldablePosture).toHaveBeenLastCalledWith('unfolded', cover.revision)
    await act(async() => rejectOld(new Error('Disconnected request')))
    expect(notifyFailure).not.toHaveBeenCalled()
    expect(postureButton('Unfold').disabled).toBe(true)
    await act(async() => completeNew(accepted('unfolded', main.revision)))
    await publish('unfolded')
    expect(postureButton('Unfold').disabled).toBe(false)
  })

  it('reports a missing frame and ends the loading state without enabling screen input', async() => {
    vi.useFakeTimers()
    setFoldablePosture.mockResolvedValue(accepted('folded', cover.revision))
    await render()
    await publish('sensor')
    await act(async() => postureButton('Fold').click())
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('true')
    await act(async() => vi.advanceTimersByTimeAsync(5000))
    expect(stream.cancel).toHaveBeenCalledExactlyOnceWith()
    expect(notifyFailure).toHaveBeenCalledExactlyOnceWith(new Error('Foldable screen did not become ready'),
      'Foldable posture')
    expect(postureGroup()?.getAttribute('aria-busy')).toBe('false')
    expect(postureButton('Unfold').disabled).toBe(true)
  })

  it('blocks posture changes in read-only Control', async() => {
    await render(true)
    await publish('sensor')
    expect(postureButton('Fold').disabled).toBe(true)
    await act(async() => postureButton('Fold').click())
    expect(setFoldablePosture).not.toHaveBeenCalled()
  })

  it('sends hardware volume keys and toggles stream audio from the toolbar', async() => {
    await render()
    expect(toolbarButton('Audio unavailable').disabled).toBe(true)

    await act(async() => toolbarButton('Mute').click())
    await act(async() => toolbarButton('Volume Down').click())
    await act(async() => toolbarButton('Volume Up').click())
    expect(keyPress.mock.calls).toEqual([['mute'], ['volume_down'], ['volume_up']])

    await act(async() => stream.audioAvailable?.(true))
    const unmuteBtn = toolbarButton('Unmute Audio')
    expect(unmuteBtn.disabled).toBe(false)
    await act(async() => unmuteBtn.click())
    expect(stream.setAudioEnabled).toHaveBeenCalledWith(true)

    const muteBtn = toolbarButton('Mute Audio')
    expect(muteBtn.getAttribute('aria-pressed')).toBe('true')
    await act(async() => muteBtn.click())
    expect(stream.setAudioEnabled).toHaveBeenCalledWith(false)
  })

  it('disables hardware volume keys in read-only mode but keeps stream audio toggleable', async() => {
    await render(true)
    expect(toolbarButton('Mute').disabled).toBe(true)
    expect(toolbarButton('Volume Down').disabled).toBe(true)
    expect(toolbarButton('Volume Up').disabled).toBe(true)

    await act(async() => stream.audioAvailable?.(true))
    expect(toolbarButton('Unmute Audio').disabled).toBe(false)
  })

  it('rotates only the web view on Rotate Left and Rotate Right without calling device rotate', async() => {
    await render(true)
    await act(async() => toolbarButton('Rotate Left').click())
    await act(async() => toolbarButton('Rotate Right').click())
    await act(async() => toolbarButton('Rotate Right').click())
    expect(stream.rotateViewBy.mock.calls).toEqual([[-90], [90], [90]])
    expect(rotate).not.toHaveBeenCalled()
  })

  it('shows floating mobile controls in standalone mobile mode and toggles audio/fill/keys', async() => {
    await render(false, 'Android', true, true)
    await act(async() => stream.audioAvailable?.(true))

    const handle = toolbarButton('Device controls')
    await act(async() => {
      handle.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, pointerId: 1, clientX: 10, clientY: 10}))
      handle.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, pointerId: 1, clientX: 10, clientY: 10}))
    })

    await act(async() => toolbarButton('Unmute Audio').click())
    expect(stream.setAudioEnabled).toHaveBeenCalledWith(true)

    await act(async() => toolbarButton('Fill Screen').click())
    expect(stream.setFillScreen).toHaveBeenCalledWith(true)

    await act(async() => toolbarButton('Rotate Right').click())
    expect(stream.rotateViewBy).toHaveBeenCalledWith(90)

    await act(async() => toolbarButton('Back').click())
    await act(async() => toolbarButton('Volume Up').click())
    expect(keyPress.mock.calls).toEqual([['back'], ['volume_up']])
  })
})
