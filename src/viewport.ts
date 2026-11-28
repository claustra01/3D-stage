import type { Calibration } from './calibration';

const screenOverride = Number(new URLSearchParams(location.search).get('screen'));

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

export function measureViewport(cal: Calibration, rect: DOMRectReadOnly): Viewport {
  const sw = screen.width;
  const sh = screen.height;
  const handheld = matchMedia('(pointer: coarse)').matches;
  // Phone CSS pixels do not correspond to the default MacBook panel width.
  // Estimate the short side consistently when the device rotates. An explicit
  // ?screen= override continues to specify the current panel width in cm.
  const explicitWidth = Number.isFinite(screenOverride) && screenOverride > 0;
  const cmPerPx = handheld && !explicitWidth ? 0.018 : cal.screenWidthCm / sw;
  const vw = rect.width;
  const vh = rect.height;

  let left: number;
  let top: number;
  if (handheld) {
    // Mobile window.screenX/outerHeight do not reliably describe browser chrome.
    left = (sw - window.innerWidth) / 2 + rect.left;
    top = (sh - window.innerHeight) / 2 + rect.top;
  } else if (document.fullscreenElement) {
    // On notched panels fullscreen content is placed below the notch, so any missing height is at the top.
    left = (sw - window.innerWidth) / 2 + rect.left;
    top = sh - window.innerHeight + rect.top;
  } else {
    left = window.screenX + (window.outerWidth - window.innerWidth) / 2 + rect.left;
    top = window.screenY + (window.outerHeight - window.innerHeight) + rect.top;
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
