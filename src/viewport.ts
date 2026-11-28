import type { Calibration } from './calibration';

/**
 * Where the browser viewport physically sits on the display panel.
 * Panel frame: origin at the panel centre, x right, y up, z towards the viewer, in cm.
 */
export interface Viewport {
  /** Physical size of the viewport (the "window" into the room). */
  w: number;
  h: number;
  /** Viewport centre in the panel frame. */
  cx: number;
  cy: number;
  /** Camera position in the panel frame. */
  camX: number;
  camY: number;
}

export function measureViewport(cal: Calibration): Viewport {
  const sw = screen.width;
  const sh = screen.height;
  const cmPerPx = cal.screenWidthCm / sw;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left: number;
  let top: number;
  if (document.fullscreenElement) {
    // On notched panels fullscreen content is placed below the notch, so any missing height is at the top.
    left = (sw - vw) / 2;
    top = sh - vh;
  } else {
    left = window.screenX + (window.outerWidth - vw) / 2;
    top = window.screenY + (window.outerHeight - vh);
  }

  const panelW = sw * cmPerPx;
  const panelH = sh * cmPerPx;
  return {
    w: vw * cmPerPx,
    h: vh * cmPerPx,
    cx: (left + vw / 2) * cmPerPx - panelW / 2,
    cy: panelH / 2 - (top + vh / 2) * cmPerPx,
    camX: 0,
    camY: panelH / 2 - cal.cameraBelowTopCm,
  };
}
