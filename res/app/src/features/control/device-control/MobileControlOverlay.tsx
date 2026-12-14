import {useCallback, useEffect, useRef, useState, type PointerEvent} from 'react'
import {ActionIcon, Tooltip} from '@mantine/core'
import {notifications} from '@mantine/notifications'
import {
  IconArrowsMaximize
  , IconAspectRatio
  , IconCircle
  , IconDots
  , IconHeadphones
  , IconHeadphonesOff
  , IconMaximize
  , IconMinimize
  , IconRotate
  , IconRotateClockwise
  , IconSquare
  , IconTriangle
  , IconVolume
  , IconVolume2
  , IconX
} from '@tabler/icons-react'
import type {Control} from '@/core/control'
import {useTranslation} from '@/core/i18n'
import classes from './MobileControlOverlay.module.css'

const HANDLE_SIZE = 38
const EDGE_MARGIN = 12
const DRAG_THRESHOLD_PX = 6
const IDLE_DIM_MS = 3000

interface Position {
  x: number
  y: number
}

function clampPosition(pos: Position, width: number, height: number): Position {
  const maxX = Math.max(EDGE_MARGIN, width - HANDLE_SIZE - EDGE_MARGIN)
  const maxY = Math.max(EDGE_MARGIN, height - HANDLE_SIZE - EDGE_MARGIN)
  return {
    x: Math.min(Math.max(pos.x, EDGE_MARGIN), maxX)
  , y: Math.min(Math.max(pos.y, EDGE_MARGIN), maxY)
  }
}

function defaultPosition(width: number, height: number): Position {
  return clampPosition({
    x: width - HANDLE_SIZE - EDGE_MARGIN
  , y: EDGE_MARGIN
  }, width, height)
}

export interface MobileControlOverlayProps {
  control: Control
  ios: boolean
  audioAvailable: boolean
  audioEnabled: boolean
  fillScreen: boolean
  viewRotation: number
  onToggleAudio: () => void
  onToggleFillScreen: () => void
  onRotateView: (delta: number) => void
  onVolumeKey: (key: 'volume_down' | 'volume_up') => void
  onStopUsing: () => void
}

export function MobileControlOverlay({
  control, ios, audioAvailable, audioEnabled, fillScreen, viewRotation
  , onToggleAudio, onToggleFillScreen, onRotateView, onVolumeKey, onStopUsing
}: MobileControlOverlayProps) {
  const {t} = useTranslation()
  const frameRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [idle, setIdle] = useState(false)
  const [fullscreen, setFullscreen] = useState(() => Boolean(document.fullscreenElement))
  const [bounds, setBounds] = useState(() => ({width: window.innerWidth, height: window.innerHeight}))
  const [position, setPosition] = useState<Position>(() =>
    defaultPosition(window.innerWidth, window.innerHeight)
  )
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    moved: boolean
  } | null>(null)

  const measureFrame = useCallback(() => {
    const el = frameRef.current
    return {
      width: el && el.clientWidth > 0 ? el.clientWidth : window.innerWidth
    , height: el && el.clientHeight > 0 ? el.clientHeight : window.innerHeight
    }
  }, [])

  useEffect(() => {
    const sync = () => {
      const next = measureFrame()
      setBounds(next)
      setPosition((current) => clampPosition(current, next.width, next.height))
    }
    sync()
    const onFullscreenChange = () => setFullscreen(Boolean(document.fullscreenElement))
    const el = frameRef.current
    const observer = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(sync) : null
    if (el) {
      observer?.observe(el)
    }
    window.addEventListener('resize', sync)
    window.addEventListener('orientationchange', sync)
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', sync)
      window.removeEventListener('orientationchange', sync)
      document.removeEventListener('fullscreenchange', onFullscreenChange)
    }
  }, [measureFrame])

  useEffect(() => {
    if (open) {
      setIdle(false)
      return undefined
    }
    setIdle(false)
    const timer = window.setTimeout(() => setIdle(true), IDLE_DIM_MS)
    return () => window.clearTimeout(timer)
  }, [open, position])

  const toggleFullscreen = useCallback(() => {
    const root = document.documentElement
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => undefined)
      return
    }
    if (typeof root.requestFullscreen === 'function') {
      root.requestFullscreen().catch(() => {
        notifications.show({
          message: t('Use Share → Add to Home Screen for fullscreen on iOS.')
        , autoClose: 4000
        })
      })
      return
    }
    notifications.show({
      message: t('Use Share → Add to Home Screen for fullscreen on iOS.')
    , autoClose: 4000
    })
  }, [t])

  function onHandlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId
    , startX: event.clientX
    , startY: event.clientY
    , originX: position.x
    , originY: position.y
    , moved: false
    }
  }

  function onHandlePointerMove(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      drag.moved = true
    }
    if (drag.moved) {
      const next = measureFrame()
      setBounds(next)
      setPosition(clampPosition({x: drag.originX + dx, y: drag.originY + dy}, next.width, next.height))
    }
  }

  function onHandlePointerUp(event: PointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    dragRef.current = null
    if (!drag.moved) {
      setOpen((value) => !value)
    }
  }

  const canRequestFullscreen = typeof document.documentElement.requestFullscreen === 'function'
  const isStandalonePwa = Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    (navigator as Navigator & {standalone?: boolean}).standalone === true
  )
  const showFullscreenButton = canRequestFullscreen || !isStandalonePwa

  const audioPlaying = audioAvailable && audioEnabled
  let audioLabel = t('Audio unavailable')
  if (audioAvailable) {
    audioLabel = audioEnabled ? t('Mute Audio') : t('Unmute Audio')
  }
  const openLeft = position.x > bounds.width / 2
  const openAbove = position.y > bounds.height / 2
  const panelClasses = [
    classes.panel
  , openLeft ? classes.panelLeft : classes.panelRight
  , openAbove ? classes.panelAbove : classes.panelBelow
  ].join(' ')
  let handleStateClass: string | undefined
  if (open) {
    handleStateClass = classes.handleOpen
  }
  else if (idle) {
    handleStateClass = classes.handleIdle
  }
  const handleClasses = [classes.handle, handleStateClass].filter(Boolean).join(' ')
  const viewSuffix = viewRotation === 0 ? '' : ` (${viewRotation}°)`

  return (
    <>
      {open && (
        <div
          className={classes.backdrop}
          onClick={() => setOpen(false)}
          onTouchStart={(event) => {
            event.stopPropagation()
            setOpen(false)
          }}
        />
      )}
      <div ref={frameRef} className={classes.safeFrame}>
        <div
          className={classes.anchor}
          style={{left: position.x, top: position.y}}
          onTouchStart={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
        >
        <button
          type='button'
          className={handleClasses}
          aria-label={open ? t('Close controls') : t('Device controls')}
          aria-expanded={open}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerUp}
          onPointerCancel={() => {
            dragRef.current = null
          }}
        >
          {open ? <IconX size={18} /> : <IconDots size={18} />}
        </button>

        {open && (
          <div className={panelClasses} role='toolbar' aria-label={t('Mobile device controls')}>
            <div className={classes.row}>
              {!ios && (
                <Tooltip label={audioLabel}>
                  <ActionIcon
                    size='lg'
                    variant={audioPlaying ? 'filled' : 'light'}
                    color={audioPlaying ? 'teal' : 'gray'}
                    disabled={!audioAvailable}
                    aria-label={audioLabel}
                    aria-pressed={audioPlaying}
                    onClick={onToggleAudio}
                  >
                    {audioPlaying ? <IconHeadphones size={18} /> : <IconHeadphonesOff size={18} />}
                  </ActionIcon>
                </Tooltip>
              )}
              {showFullscreenButton && (
                <Tooltip label={fullscreen ? t('Exit Fullscreen') : t('Fullscreen')}>
                  <ActionIcon
                    size='lg'
                    variant={fullscreen ? 'filled' : 'light'}
                    color={fullscreen ? 'cyan' : 'gray'}
                    aria-label={fullscreen ? t('Exit Fullscreen') : t('Fullscreen')}
                    aria-pressed={fullscreen}
                    onClick={toggleFullscreen}
                  >
                    {fullscreen ? <IconMinimize size={18} /> : <IconMaximize size={18} />}
                  </ActionIcon>
                </Tooltip>
              )}
              <Tooltip label={fillScreen ? t('Fit Screen') : t('Fill Screen')}>
                <ActionIcon
                  size='lg'
                  variant={fillScreen ? 'filled' : 'light'}
                  color={fillScreen ? 'blue' : 'gray'}
                  aria-label={fillScreen ? t('Fit Screen') : t('Fill Screen')}
                  aria-pressed={fillScreen}
                  onClick={onToggleFillScreen}
                >
                  {fillScreen ? <IconAspectRatio size={18} /> : <IconArrowsMaximize size={18} />}
                </ActionIcon>
              </Tooltip>
              {!ios && (
                <>
                  <Tooltip label={`${t('Rotate Left')}${viewSuffix}`}>
                    <ActionIcon
                      size='lg'
                      variant={viewRotation !== 0 ? 'light' : 'default'}
                      aria-label={t('Rotate Left')}
                      onClick={() => onRotateView(-90)}
                    >
                      <IconRotate size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={`${t('Rotate Right')}${viewSuffix}`}>
                    <ActionIcon
                      size='lg'
                      variant={viewRotation !== 0 ? 'light' : 'default'}
                      aria-label={t('Rotate Right')}
                      onClick={() => onRotateView(90)}
                    >
                      <IconRotateClockwise size={18} />
                    </ActionIcon>
                  </Tooltip>
                </>
              )}
            </div>

            <div className={classes.divider} />

            <div className={classes.row}>
              {!ios && (
                <Tooltip label={t('Back')}>
                  <ActionIcon
                    size='lg'
                    variant='default'
                    disabled={control.readOnly}
                    aria-label={t('Back')}
                    onClick={() => control.keyPress('back')}
                  >
                    <IconTriangle size={16} style={{transform: 'rotate(-90deg)'}} />
                  </ActionIcon>
                </Tooltip>
              )}
              <Tooltip label={t('Home')}>
                <ActionIcon
                  size='lg'
                  variant='default'
                  disabled={control.readOnly}
                  aria-label={t('Home')}
                  onClick={() => control.keyPress('home')}
                >
                  <IconCircle size={17} />
                </ActionIcon>
              </Tooltip>
              {!ios && (
                <>
                  <Tooltip label={t('App switch')}>
                    <ActionIcon
                      size='lg'
                      variant='default'
                      disabled={control.readOnly}
                      aria-label={t('App switch')}
                      onClick={() => control.keyPress('app_switch')}
                    >
                      <IconSquare size={15} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('Volume Down')}>
                    <ActionIcon
                      size='lg'
                      variant='default'
                      disabled={control.readOnly}
                      aria-label={t('Volume Down')}
                      onClick={() => onVolumeKey('volume_down')}
                    >
                      <IconVolume2 size={18} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={t('Volume Up')}>
                    <ActionIcon
                      size='lg'
                      variant='default'
                      disabled={control.readOnly}
                      aria-label={t('Volume Up')}
                      onClick={() => onVolumeKey('volume_up')}
                    >
                      <IconVolume size={18} />
                    </ActionIcon>
                  </Tooltip>
                </>
              )}
              <Tooltip label={t('Stop Using')}>
                <ActionIcon
                  size='lg'
                  variant='light'
                  color='red'
                  aria-label={t('Stop Using')}
                  onClick={onStopUsing}
                >
                  <IconX size={18} />
                </ActionIcon>
              </Tooltip>
            </div>
          </div>
        )}
        </div>
      </div>
    </>
  )
}
