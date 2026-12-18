/**
 * Safari 13–15 / WebKitGTK 2.28–2.36 compatible rounded-rectangle subpath helper.
 * Mirrors standard Canvas 2D rounded-rect path semantics using pure
 * `moveTo` / `arcTo` / `closePath` calls with zero external dependencies.
 */
export function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | readonly number[],
): void {
  const rx = w < 0 ? x + w : x;
  const ry = h < 0 ? y + h : y;
  const rw = Math.abs(w);
  const rh = Math.abs(h);
  const maxR = Math.max(0, Math.min(rw / 2, rh / 2));

  const clampR = (v: number): number => {
    const n = Number.isFinite(v) ? v : 0;
    return Math.max(0, Math.min(maxR, n));
  };

  let tl = 0;
  let tr = 0;
  let br = 0;
  let bl = 0;
  if (typeof r === 'number') {
    tl = tr = br = bl = clampR(r);
  } else if (r.length === 1) {
    tl = tr = br = bl = clampR(r[0] ?? 0);
  } else if (r.length === 2) {
    tl = br = clampR(r[0] ?? 0);
    tr = bl = clampR(r[1] ?? 0);
  } else if (r.length === 3) {
    tl = clampR(r[0] ?? 0);
    tr = bl = clampR(r[1] ?? 0);
    br = clampR(r[2] ?? 0);
  } else if (r.length >= 4) {
    tl = clampR(r[0] ?? 0);
    tr = clampR(r[1] ?? 0);
    br = clampR(r[2] ?? 0);
    bl = clampR(r[3] ?? 0);
  }

  ctx.moveTo(rx + tl, ry);
  ctx.lineTo(rx + rw - tr, ry);
  if (tr > 0) ctx.arcTo(rx + rw, ry, rx + rw, ry + tr, tr);
  ctx.lineTo(rx + rw, ry + rh - br);
  if (br > 0) ctx.arcTo(rx + rw, ry + rh, rx + rw - br, ry + rh, br);
  ctx.lineTo(rx + bl, ry + rh);
  if (bl > 0) ctx.arcTo(rx, ry + rh, rx, ry + rh - bl, bl);
  ctx.lineTo(rx, ry + tl);
  if (tl > 0) ctx.arcTo(rx, ry, rx + tl, ry, tl);
  ctx.closePath();
}
