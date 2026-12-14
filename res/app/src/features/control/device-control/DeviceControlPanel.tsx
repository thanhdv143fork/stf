import {useCallback, useEffect, useRef, useState, type DragEvent} from 'react'
import {Button} from '@mantine/core'
import {
  IconCircle
  , IconMenu2
  , IconSquare
  , IconTriangle
} from '@tabler/icons-react'
import {useTranslation} from '@/core/i18n'
import {notifyFailure} from '@/ui/notify'
import type {FoldablePostureMode} from '../../../../../../lib/types/android-display'
import {DeviceScreen, type ScreenAudioControl} from '../screen/DeviceScreen'
import type {AndroidDisplayState, FoldSwitchScreen} from '../screen/screen-stream'
import type {PaneProps} from '../types'
import {DeviceContextMenu} from './DeviceContextMenu'
import {DeviceControlKey} from './DeviceControlKey'
import {DeviceToolbar} from './DeviceToolbar'
import {MobileControlOverlay} from './MobileControlOverlay'
import {installDroppedFiles} from './install-file'
import {useControlHotkeys} from './use-control-hotkeys'
import {useDeviceActions} from './use-device-actions'
import classes from './DeviceControlPanel.module.css'

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

const FOLD_FRAME_TIMEOUT_MS = 5000

interface PostureRequest {
  control: PaneProps['control']
  mode: FoldablePostureMode
  expectedRevision?: string
  timer?: ReturnType<typeof setTimeout>
}

export default function DeviceControlPanel({device, control, standalone, mobile = false}: PaneProps & {
  standalone?: boolean
  mobile?: boolean
}) {
  const {t} = useTranslation()
  const [showScreen, setShowScreen] = useState(true)
  const [audioAvailable, setAudioAvailable] = useState(false)
  const [audioEnabled, setAudioEnabled] = useState(false)
  const [viewRotation, setViewRotation] = useState(0)
  const [fillScreen, setFillScreen] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [androidDisplay, setAndroidDisplay] = useState<AndroidDisplayState | null>(null)
  const [androidInputRevision, setAndroidInputRevision] = useState<string | null>(null)
  const [streamRotationSupported, setStreamRotationSupported] = useState(false)
  const [postureRequest, setPostureRequest] = useState<PostureRequest | null>(null)
  const activeRequest = useRef(postureRequest)
  const foldSwitchRef = useRef<FoldSwitchScreen>(null)
  const audioRef = useRef<ScreenAudioControl>(null)
  const ios = device.platform === 'iOS'
  const posturePending = postureRequest?.control === control
  const postureReady = androidInputRevision === androidDisplay?.selected.revision
  const actions = useDeviceActions(device, control, !ios && streamRotationSupported ? {
    angle: androidDisplay?.selected.rotation ?? null
  , revision: androidInputRevision
  , ready: showScreen && postureReady && !!androidDisplay?.posture && !posturePending
  } : undefined)
  const finishPostureRequest = useCallback(() => {
    clearTimeout(activeRequest.current?.timer)
    activeRequest.current = null
    setPostureRequest(null)
  }, [])
  const updateAndroidDisplay = useCallback((state: AndroidDisplayState | null) => {
    setAndroidDisplay(state)
    if (state?.posture || state?.projection) {
      setStreamRotationSupported(true)
    }
    if (!state) {
      setAndroidInputRevision(null)
      finishPostureRequest()
    }
  }, [finishPostureRequest])
  const updateAndroidInput = useCallback((revision: string | null) => {
    setAndroidInputRevision(revision)
    const request = activeRequest.current
    if (revision && request?.expectedRevision &&
      (request.expectedRevision === revision || request.mode === 'sensor')) {
      finishPostureRequest()
    }
  }, [finishPostureRequest])

  useEffect(() => () => {
    clearTimeout(activeRequest.current?.timer)
    activeRequest.current = null
  }, [])

  const toggleAudio = useCallback(() => {
    const next = !audioEnabled
    setAudioEnabled(next)
    audioRef.current?.setAudioEnabled(next)
  }, [audioEnabled])

  const rotateView = useCallback((delta: number) => {
    setViewRotation((current) => ((current + delta) % 360 + 360) % 360)
    audioRef.current?.rotateViewBy(delta)
  }, [])

  const toggleFillScreen = useCallback(() => {
    const next = !fillScreen
    setFillScreen(next)
    audioRef.current?.setFillScreen(next)
  }, [fillScreen])

  useEffect(() => {
    if (!mobile) {
      return undefined
    }
    const prevHtmlBg = document.documentElement.style.background
    const prevBodyBg = document.body.style.background
    const prevHtmlOverflow = document.documentElement.style.overflow
    const prevBodyOverflow = document.body.style.overflow
    document.documentElement.style.background = '#000'
    document.body.style.background = '#000'
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    const resetScroll = () => {
      window.scrollTo(0, 0)
      document.documentElement.scrollTop = 0
      document.body.scrollTop = 0
    }
    const timers: number[] = []
    const onOrientationChange = () => {
      resetScroll()
      timers.push(window.setTimeout(resetScroll, 150))
      timers.push(window.setTimeout(resetScroll, 350))
    }
    resetScroll()
    window.addEventListener('orientationchange', onOrientationChange)
    window.addEventListener('resize', resetScroll)
    window.visualViewport?.addEventListener('resize', resetScroll)
    window.visualViewport?.addEventListener('scroll', resetScroll)
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer))
      window.removeEventListener('orientationchange', onOrientationChange)
      window.removeEventListener('resize', resetScroll)
      window.visualViewport?.removeEventListener('resize', resetScroll)
      window.visualViewport?.removeEventListener('scroll', resetScroll)
      document.documentElement.style.background = prevHtmlBg
      document.body.style.background = prevBodyBg
      document.documentElement.style.overflow = prevHtmlOverflow
      document.body.style.overflow = prevBodyOverflow
    }
  }, [mobile])

  useEffect(() => {
    if (!mobile || !navigator.wakeLock) {
      return undefined
    }
    let sentinel: WakeLockSentinel | null = null
    let disposed = false
    const acquire = () => {
      if (disposed || document.hidden) {
        return
      }
      navigator.wakeLock.request('screen')
        .then((lock) => {
          if (disposed) {
            lock.release().catch(() => undefined)
            return
          }
          sentinel = lock
        })
        .catch(() => undefined)
    }
    const onVisibility = () => {
      if (!document.hidden) {
        acquire()
      }
    }
    acquire()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      sentinel?.release().catch(() => undefined)
    }
  }, [mobile])

  const pressVolumeKey = useCallback((key: 'mute' | 'volume_down' | 'volume_up') => {
    if (!control.readOnly) {
      control.keyPress(key)
    }
  }, [control])

  useControlHotkeys(control, actions, ios, control.readOnly)

  function onDragOver(event: DragEvent) {
    if (!control.readOnly && hasFiles(event)) {
      event.preventDefault()
      setDragOver(true)
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    setDragOver(false)
    if (control.readOnly) {
      return
    }
    const files = Array.from(event.dataTransfer.files)
    if (files.length) {
      installDroppedFiles(control, files)
    }
  }

  async function setFoldablePosture(mode: FoldablePostureMode) {
    const posture = androidDisplay?.posture
    if (!posture || posture === mode || !postureReady || activeRequest.current ||
      control.readOnly || actions.rotationDisabled || !foldSwitchRef.current?.prepareFoldSwitch(mode)) {
      return
    }
    const request: PostureRequest = {control, mode}
    const {revision} = androidDisplay.selected
    activeRequest.current = request
    setPostureRequest(request)
    try {
      const result = await control.setFoldablePosture(mode, revision)
      if (activeRequest.current !== request) {
        return
      }
      const expected = result.body?.revision
      if (result.body?.mode !== mode || typeof expected !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(expected)) {
        throw new Error('Foldable posture response did not confirm the screen revision')
      }
      request.expectedRevision = expected
      request.timer = setTimeout(() => {
        if (activeRequest.current === request) {
          finishPostureRequest()
          foldSwitchRef.current?.cancelFoldSwitch()
          notifyFailure(new Error('Foldable screen did not become ready'), t('Foldable posture'))
        }
      }, FOLD_FRAME_TIMEOUT_MS)
      foldSwitchRef.current?.acceptFoldSwitch(expected)
    }
    catch (error) {
      if (activeRequest.current === request) {
        finishPostureRequest()
        foldSwitchRef.current?.cancelFoldSwitch()
        notifyFailure(error, t('Foldable posture'))
      }
    }
  }

  const postureOptions: {mode: FoldablePostureMode, label: string}[] = [
    {mode: 'folded', label: t('Fold')}
    , {mode: 'unfolded', label: t('Unfold')}
    , {mode: 'sensor', label: t('Follow hinge')}
  ]
  const postureButtons = !ios && showScreen && androidDisplay?.posture && (
    <div className={classes.postureControls} role='group' aria-label={t('Foldable posture')} aria-busy={posturePending}>
      <Button.Group>
        {postureOptions.map(({mode, label}) => {
          const selected = mode === androidDisplay.posture
          return (
            <Button
              key={mode}
              className={classes.postureButton}
              size='xs'
              variant={selected ? 'filled' : 'default'}
              aria-pressed={selected}
              data-pending={posturePending && !selected && postureRequest?.mode === mode ? true : undefined}
              disabled={control.readOnly || posturePending || !postureReady || actions.rotationDisabled}
              onClick={() => setFoldablePosture(mode)}
            >
              {label}
            </Button>
          )
        })}
      </Button.Group>
    </div>
  )

  const stageBody = (
    <div
      className={`${classes.stage} ${dragOver ? `${classes.dragover} dragover` : ''}`}
      onDragOver={onDragOver}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      onContextMenu={mobile ? (event) => event.preventDefault() : undefined}
    >
      <DeviceScreen
        device={device}
        control={control}
        showScreen={showScreen}
        mobile={mobile}
        androidDisplay={androidDisplay}
        posturePending={posturePending}
        onAndroidDisplayChange={updateAndroidDisplay}
        onAndroidInputReady={updateAndroidInput}
        onFoldSwitchInterrupted={finishPostureRequest}
        onAudioAvailable={setAudioAvailable}
        foldSwitchRef={foldSwitchRef}
        audioRef={audioRef}
      />
    </div>
  )

  const stage = mobile ? stageBody : (
    <DeviceContextMenu
      device={device}
      control={control}
      rotationActions={{rotateBy: delta => rotateView(-delta), rotationDisabled: false}}
      onStopUsing={() => actions.stopUsing(device)}
    >
      {stageBody}
    </DeviceContextMenu>
  )

  if (standalone) {
    return (
      <div className={`${classes.panel} ${classes.standalone}${mobile ? ` ${classes.mobile}` : ''} interact-control stf-device-control`}>
        {stage}
        {mobile && (
          <MobileControlOverlay
            control={control}
            ios={ios}
            audioAvailable={audioAvailable}
            audioEnabled={audioEnabled}
            fillScreen={fillScreen}
            viewRotation={viewRotation}
            onToggleAudio={toggleAudio}
            onToggleFillScreen={toggleFillScreen}
            onRotateView={rotateView}
            onVolumeKey={pressVolumeKey}
            onStopUsing={() => actions.stopUsing(device)}
          />
        )}
      </div>
    )
  }

  return (
    <div className={`${classes.panel} interact-control stf-device-control`}>
      <DeviceToolbar
        device={device}
        actions={actions}
        readOnly={control.readOnly}
        showScreen={showScreen}
        postureButtons={postureButtons}
        audioAvailable={audioAvailable}
        audioEnabled={audioEnabled}
        onToggleAudio={toggleAudio}
        onVolumeKey={pressVolumeKey}
        viewRotation={viewRotation}
        onRotateView={rotateView}
        onToggleScreen={() => setShowScreen((value) => !value)}
      />
      {stage}
      <div className={`${classes.bottom} stf-vnc-bottom`}>
        <div className={`${classes.navPill} controls`}>
          {!ios && <><DeviceControlKey control={control} deviceKey='menu' title={t('Menu')}>
            <IconMenu2 size={18} className={classes.navMenuKey} />
          </DeviceControlKey>
          <DeviceControlKey control={control} deviceKey='back' title={t('Back')}>
            <IconTriangle size={18} style={{transform: 'rotate(-90deg)'}} />
          </DeviceControlKey>
          </>}
          <DeviceControlKey control={control} deviceKey='home' title={t('Home')}>
            <IconCircle size={20} />
          </DeviceControlKey>
          {!ios && <DeviceControlKey control={control} deviceKey='app_switch' title={t('App switch')}>
            <IconSquare size={17} />
          </DeviceControlKey>}
        </div>
      </div>
    </div>
  )
}
