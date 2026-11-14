/**
 * Colour grading for the night look, as a 3D lookup table (LUT): for every input
 * colour, the colour it should become. Films and games grade this way because the GPU
 * applies any grade, however complicated, with one texture read per pixel.
 *
 * This grade: shadows lean teal, highlights lean warm magenta, a gentle S-curve for
 * contrast and a little extra saturation. Pure numbers, no Three.js, so it's tested.
 */

export type Rgb = [number, number, number];

/** Grades one display colour (sRGB, 0 to 1 per channel). */
export function grade([r, g, b]: Rgb, strength = 1): Rgb {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Fades out toward pure black, so black stays black instead of turning blue.
  const shadow = (1 - luma) * (1 - luma) * Math.min(1, luma * 8);
  const highlight = luma * luma;
  const out: Rgb = [r, g, b];
  const teal: Rgb = [-0.03, 0.02, 0.05];
  const magenta: Rgb = [0.05, -0.015, 0.03];
  for (let i = 0; i < 3; i++) {
    let c = out[i] as number;
    c += (teal[i] as number) * shadow + (magenta[i] as number) * highlight;
    // Gentle S-curve: a quarter of the way toward smoothstep.
    const s = Math.min(1, Math.max(0, c));
    c = c + (s * s * (3 - 2 * s) - s) * 0.25;
    // Saturation: push away from grey by 12%.
    c = luma + (c - luma) * 1.12;
    out[i] = c;
  }
  return out.map((c, i) =>
    clamp01((1 - strength) * ([r, g, b][i] as number) + strength * c),
  ) as Rgb;
}

/**
 * The whole grade as RGBA bytes for a size³ 3D texture. Red changes fastest, then
 * green, then blue, which is the layout WebGL expects.
 */
export function gradeLut(size: number): Uint8Array {
  const data = new Uint8Array(size * size * size * 4);
  let i = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const [or, og, ob] = grade([r / (size - 1), g / (size - 1), b / (size - 1)]);
        data[i++] = Math.round(or * 255);
        data[i++] = Math.round(og * 255);
        data[i++] = Math.round(ob * 255);
        data[i++] = 255;
      }
    }
  }
  return data;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
