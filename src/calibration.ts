/**
 * Physical facts about this display and camera. Everything in the scene is in centimetres,
 * so these numbers decide whether the room behind the glass sits still while the head moves.
 */
export interface Calibration {
  /** Physical width of the whole display panel. MacBook Pro 14" (3024x1964 @ 254 ppi) = 30.24 cm. */
  screenWidthCm: number;
  /** Camera centre measured down from the top edge of the panel (the notch). */
  cameraBelowTopCm: number;
  /**
   * Horizontal field of view of the frames the camera delivers. Turns the eyes' pixel offset into an
   * angle, so it sets how far the view swings for a given head movement.
   */
  hfovDeg: number;
  /** Distance between the eye centres (only used to show the measured distance). */
  ipdCm: number;
  /**
   * Viewing distance the picture is drawn for. Fixed on purpose: the picture must not change as you
   * lean in or out, so the room grows when you approach it, like a real object.
   */
  viewDistanceCm: number;
  /** Preferred camera (the built-in one is picked automatically the first time). */
  cameraId?: string;
}

const STORAGE_KEY = 'window-room/calibration/v1';

export const DEFAULTS: Readonly<Calibration> = {
  screenWidthCm: 30.24,
  cameraBelowTopCm: 0.35,
  hfovDeg: 70,
  ipdCm: 6.3,
  viewDistanceCm: 55,
};

export function loadCalibration(): Calibration {
  let stored: Partial<Calibration> = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  } catch {
    stored = {};
  }
  const cal: Calibration = { ...DEFAULTS, ...stored };

  // URL overrides, e.g. ?screen=34.56&fov=75&ipd=6.1 (not persisted).
  const q = new URLSearchParams(location.search);
  const num = (k: string) => {
    const v = Number(q.get(k));
    return q.has(k) && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  cal.screenWidthCm = num('screen') ?? cal.screenWidthCm;
  cal.hfovDeg = num('fov') ?? cal.hfovDeg;
  cal.ipdCm = num('ipd') ?? cal.ipdCm;
  cal.viewDistanceCm = num('dist') ?? cal.viewDistanceCm;
  return cal;
}

export function saveCalibration(cal: Calibration): void {
  const { hfovDeg, cameraId } = cal;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ hfovDeg, cameraId }));
}
