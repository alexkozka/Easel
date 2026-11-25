// Easel: curve math. An ease is { out, in, outSlope, inSlope }:
// influence in percent, slope as a multiple of the span's average speed.
(function (root) {
  "use strict";

  function controlPoints(e) {
    const ox = e.out / 100;
    const ix = e.in / 100;
    return { x1: ox, y1: e.outSlope * ox, x2: 1 - ix, y2: 1 - e.inSlope * ix };
  }

  function bezier(a, b, t) {
    const u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  }

  // x(t) is monotonic because both control x values stay inside 0..1.
  function valueAt(e, x) {
    const c = controlPoints(e);
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (bezier(c.x1, c.x2, mid) < x) lo = mid; else hi = mid;
    }
    return bezier(c.y1, c.y2, (lo + hi) / 2);
  }

  function sampleValue(e, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push([i / n, valueAt(e, i / n)]);
    return pts;
  }

  function derivative(a, b, t) {
    const u = 1 - t;
    return 3 * u * u * a + 6 * u * t * (b - a) + 3 * t * t * (1 - b);
  }

  // Speed = dy/dx, sampled along the curve parameter so steep ramps near the
  // ends get enough points and the line starts and ends at its true speed.
  // Very high speeds are squashed smoothly (not cut flat) so a peak keeps its
  // pointed tip and a 100/100 spike, which is infinite, stays drawable.
  const SPEED_LIMIT = 40;
  const soften = v => SPEED_LIMIT * Math.tanh(v / SPEED_LIMIT);

  // Speed samples scaled so the tallest absolute speed is 1.
  function sampleSpeed(e, n) {
    const c = controlPoints(e), raw = [];
    let max = 1e-6;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const dx = derivative(c.x1, c.x2, t);
      const dy = derivative(c.y1, c.y2, t);
      const v = soften(dy / Math.max(dx, 1e-9));
      raw.push([bezier(c.x1, c.x2, t), v]);
      max = Math.max(max, Math.abs(v));
    }
    return raw.map(p => [p[0], p[1] / max]);
  }

  const api = { controlPoints, valueAt, sampleValue, sampleSpeed };
  root.EaselCurve = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
