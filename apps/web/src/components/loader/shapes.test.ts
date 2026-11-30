import { describe, expect, it } from "vitest";
import { LOOP_MS, MORPH_MS, SAMPLES, SHAPES, STEP_MS, STILL_PATHS, ease, frameAt, loopAnimation, morphPath, steppedAnimation } from "./shapes";

/** Every point of a path, from its M/L commands. */
const points = (d: string) => [...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe("loader shapes", () => {
  it("are the eight shapes, in order", () => {
    expect(SHAPES.map((s) => s.name)).toEqual([
      "arch",
      "4-point sparkle",
      "8-point star",
      "stacked ellipses",
      "circle",
      "clover",
      "squircle",
      "split dome",
    ]);
  });

  it("share one structure, so any shape morphs into any other", () => {
    for (const s of SHAPES) {
      for (const p of s.pieces) {
        expect(p.r).toHaveLength(SAMPLES);
        expect(p.r.every((r) => Number.isFinite(r) && r >= 0 && r < 60)).toBe(true);
      }
    }
  });

  it("stay inside the viewBox and centred, so nothing jumps between shapes", () => {
    for (const [i, d] of STILL_PATHS.entries()) {
      const pts = points(d);
      const xs = pts.map(([x]) => x);
      const ys = pts.map(([, y]) => y);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(5);
      expect(Math.max(...xs)).toBeLessThanOrEqual(95);
      expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 50), SHAPES[i].name).toBeLessThan(1.5);
      expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 50), SHAPES[i].name).toBeLessThan(1.5);
    }
  });

  it("draw one piece for single shapes and two for the stacked ellipses and the split dome", () => {
    expect(STILL_PATHS.map((d) => (d.match(/M/g) ?? []).length)).toEqual([1, 1, 1, 2, 1, 1, 1, 2]);
  });

  it("put the sparkle's four and the star's eight tips on samples", () => {
    const tips = (r: number[]) => r.filter((v, i) => v > r[(i + 1) % r.length] && v > r[(i - 1 + r.length) % r.length]).length;
    expect(tips(SHAPES[1].pieces[0].r)).toBe(4);
    expect(tips(SHAPES[2].pieces[0].r)).toBe(8);
  });

  it("morph through real in-between outlines, not a crossfade", () => {
    const mid = morphPath(4, 5, 0.5); // circle → clover
    expect(mid).not.toBe(STILL_PATHS[4]);
    expect(mid).not.toBe(STILL_PATHS[5]);
    expect(morphPath(4, 5, 0)).toBe(STILL_PATHS[4]);
    expect(morphPath(4, 5, 1)).toBe(STILL_PATHS[5]);
  });
});

describe("loader timeline", () => {
  it("is 120ms of morph and 220ms of hold per shape: a 2.72s loop", () => {
    expect(STEP_MS).toBe(340);
    expect(LOOP_MS).toBe(2720);
  });

  it("morphs into each shape in turn, then holds it", () => {
    expect(frameAt(0)).toEqual({ from: 7, to: 0, progress: 0 }); // split dome → arch, starting
    expect(frameAt(MORPH_MS)).toEqual({ from: 7, to: 0, progress: 1 }); // the arch, held
    expect(frameAt(STEP_MS + MORPH_MS / 2)).toMatchObject({ from: 0, to: 1, progress: 0.5 });
    expect(frameAt(STEP_MS * 7 + 200)).toMatchObject({ from: 6, to: 7, progress: 1 });
    expect(frameAt(LOOP_MS)).toEqual(frameAt(0)); // loops
  });

  it("eases in and out", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBe(0.5);
    expect(ease(0.1)).toBeLessThan(0.1);
    expect(ease(0.9)).toBeGreaterThan(0.9);
  });
});


describe("loader animation (SVG <animate>, no JavaScript)", () => {
  const loop = loopAnimation();
  const values = loop.values.split(";");
  const times = loop.keyTimes.split(";").map(Number);

  it("keys a start, a halfway outline and an end per shape, then the loop's end", () => {
    expect(values).toHaveLength(8 * 3 + 1);
    expect(times).toHaveLength(values.length);
    expect(loop.keySplines.split(";")).toHaveLength(values.length - 1);
    expect(loop.dur).toBe("2.72s");
  });

  it("gives every frame the same commands, so the browser can interpolate them", () => {
    const shape = (d: string) => d.replace(/[-\d.]+/g, "#");
    expect(new Set(values.map(shape)).size).toBe(1);
  });

  it("runs from 0 to 1 in order and ends where it starts, so the loop is seamless", () => {
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBe(1);
    expect(times.every((t, i) => i === 0 || t > times[i - 1])).toBe(true);
    expect(values[values.length - 1]).toBe(values[0]);
  });

  it("morphs 120ms and holds 220ms per shape", () => {
    expect((times[2] - times[0]) * 2720).toBeCloseTo(120, 0);
    expect((times[3] - times[2]) * 2720).toBeCloseTo(220, 0);
  });

  it("slows down only in dev previews", () => {
    expect(loopAnimation(6).dur).toBe("16.32s");
  });

  it("steps through the eight shapes every 800ms under reduced motion", () => {
    const s = steppedAnimation();
    expect(s.values.split(";")).toHaveLength(8);
    expect(s.dur).toBe("6.4s");
  });
});
