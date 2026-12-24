/** How far in from its edge a piece of glass is curved, in px, and how far it bends light there. */
export const BEZEL = 18
export const BEND = 34

/**
 * What a pane with round corners does to the picture under it, as pixels of a displacement
 * map: red moves it sideways and green up or down, with 128 for not at all. In the middle
 * glass is flat and changes nothing; towards the edge it curves, and shows what lies further in.
 */
export function lensMap(width: number, height: number, radius: number, bezel = BEZEL): Uint8ClampedArray {
  const map = new Uint8ClampedArray(width * height * 4)
  const r = Math.min(radius, width / 2, height / 2)
  const depth = Math.max(1, Math.min(bezel, width / 2, height / 2))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - width / 2
      const py = y + 0.5 - height / 2
      // From the rectangle the corners are drawn around: past it, distance is to a corner's centre.
      const qx = Math.abs(px) - (width / 2 - r)
      const qy = Math.abs(py) - (height / 2 - r)
      const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
      const inside = r - corner - Math.min(Math.max(qx, qy), 0)

      // Which way is out: along the nearer side, or away from the corner's centre.
      let nx = 0
      let ny = 0
      if (corner > 0) {
        nx = Math.max(qx, 0) / corner
        ny = Math.max(qy, 0) / corner
      } else if (qx > qy) nx = 1
      else ny = 1

      const curve = Math.min(1, Math.max(0, 1 - inside / depth))
      const bend = curve * curve * 127
      const i = (y * width + x) * 4
      map[i] = 128 - Math.sign(px) * nx * bend
      map[i + 1] = 128 - Math.sign(py) * ny * bend
      map[i + 2] = 128
      map[i + 3] = 255
    }
  }
  return map
}
