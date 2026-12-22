/**
 * Hi-res CPU Fortress: a castle courtyard with one wing per CPU cluster (E, P,
 * or E, P0, P1, … on larger chips) and one brick tower per core.
 * Tower height = core busy % (0–100 → 4–92 px), banner height = that cluster's
 * freq / max, towers above 85% burn. Each wing's header has its cluster's
 * numbers. Layout and label rules: src/world/cpu-wings.ts. Without sudo there is no frequency data
 * (maxFreqMHz 0): the banner is hidden and the header reads NO SUDO · FREQ N/A.
 */
import { mix, type Color, type PixelCanvas } from "../../engine/canvas.ts";
import { ADVANCE, drawText, drawTextCentered, textWidth } from "../../engine/font5x7.ts";
import { P } from "../../engine/palette.ts";
import { bevel, bricks, glow, outlined, type BrickStyle } from "../../engine/paint.ts";
import { hash, type DrawCtx } from "../../world/common.ts";
import { busyLabel, coreLabel, layoutWings, wingHeader, type WingGeometry } from "../../world/cpu-wings.ts";
import type { CoreKind } from "../../core/snapshot.ts";
import { stamped } from "../../engine/stamp.ts";
import { FLAME, W, X, drawHintHi, drawHudHi, drawMountains, drawNightSky } from "../common.ts";

const FLOOR = 150;
const MAX_H = 92;
const WALL_TOP = 50;

const STYLE: Record<CoreKind, BrickStyle & { text: Color }> = {
  E: { base: P.eBrick, light: P.eBrickLight, dark: P.eBrickDark, mortar: mix(P.eBrickDark, X.outline, 0.5), text: P.eBrickLight },
  P: { base: P.pBrick, light: P.pBrickLight, dark: P.pBrickDark, mortar: mix(P.pBrickDark, X.outline, 0.5), text: P.pBrickLight },
};
const GEO: WingGeometry = {
  width: W,
  roomy: { pole: 7, left: 16, right: 8, pad: 6 },
  compact: { pole: 4, left: 18, right: 4, pad: 3 },
  tiny: { pole: 2, left: 6, right: 5, pad: 3 },
  gaps: [{ gap: 10, minW: 10 }, { gap: 4, minW: 4 }, { gap: 2, minW: 1 }],
  maxW: 24,
  minPitch: 6,
  minSlot: 136,
  textW: (chars) => chars * ADVANCE,
  coreSep: 3,
  maxPctRows: 3,
};
/** Busy label rows by row count, then the core number row, all between FLOOR and the hint bar. */
const LABEL_Y: Record<number, { pct: number[]; core: number }> = {
  1: { pct: [156], core: 166 },
  2: { pct: [153, 161], core: 171 },
  3: { pct: [150, 158, 166], core: 174 },
};
const BACK_WALL: BrickStyle = { base: 0x2f3142, light: 0x3c3f55, dark: 0x25273a, mortar: 0x1c1d2b };

function courtyard(cv: PixelCanvas, t: number, moon: boolean): void {
  drawNightSky(cv, 11, FLOOR, t, moon);
  drawMountains(cv, FLOOR - 30, 40, 22, 2.1);
  // floor flagstones (static: cached after the first draw)
  stamped(cv, "cpu.floor", floor);
}

function floor(cv: PixelCanvas): void {
  for (let y = FLOOR; y < 181; y++) {
    for (let x = 0; x < W; x++) {
      const row = Math.floor((y - FLOOR) / 8);
      const bx = (x + (row % 2) * 8) % 16;
      const by = (y - FLOOR) % 8;
      let c: Color = P.stone;
      if (by === 7 || bx === 15) c = P.stoneDeep;
      else if (by === 0 || bx === 0) c = P.stoneLight;
      else if (hash(x >> 2, y >> 1, 5) < 0.08) c = P.stoneDark;
      cv.set(x, y, c);
    }
  }
}

function backWall(cv: PixelCanvas, x0: number, x1: number): void {
  stamped(cv, `cpu.wall:${x0},${x1}`, (l) => backWallRaw(l, x0, x1));
}

function backWallRaw(cv: PixelCanvas, x0: number, x1: number): void {
  outlined(cv, X.outline, (l) => {
    bricks(l, x0, WALL_TOP, x1 - x0, FLOOR - WALL_TOP, BACK_WALL, 10, 5, x0);
    for (let x = x0; x < x1; x += 10) bevel(l, x, WALL_TOP - 6, 6, 6, BACK_WALL.base, BACK_WALL.light, BACK_WALL.dark);
  });
  // arched windows in the back wall
  for (let x = x0 + 14; x < x1 - 10; x += 34) {
    cv.rect(x, WALL_TOP + 12, 6, 12, X.outline);
    cv.rect(x + 1, WALL_TOP + 10, 4, 2, X.outline);
    cv.rect(x + 1, WALL_TOP + 14, 4, 8, mix(X.outline, X.window, 0.25));
  }
}

function tower(cv: PixelCanvas, x: number, w: number, h: number, gap: number, s: BrickStyle, t: number, seed: number): void {
  const top = FLOOR - h;
  const lip = Math.max(0, Math.min(2, (gap - 2) >> 1)); // cap overhang; leaves room for both outlines
  outlined(cv, X.outline, (l) => {
    bricks(l, x, top, w, h, s, 8, 4, seed);
    // cap with merlons, up to 2 px wider than the shaft on each side
    bevel(l, x - lip, top - 4, w + 2 * lip, 4, s.base, s.light, s.dark);
    for (let mx = x - lip; mx < x + w + lip; mx += 6) bevel(l, mx, top - 8, gap < 10 ? Math.min(4, x + w + lip - mx) : 4, 4, s.base, s.light, s.dark);
    // arrow slit
    if (h > 26) l.rect(x + Math.floor(w / 2) - 1, top + 8, 2, 7, X.outline);
  });
  // heat: flames on top above 85%
  const heat = (h / MAX_H - 0.85) / 0.15;
  if (heat > 0) {
    glow(cv, x + w / 2, top - 10, Math.min(14, w + 4), P.lava, 0.35 + heat * 0.3);
    for (let fx = x; fx < x + w - 2; fx += 6) cv.blit(FLAME[Math.floor(t * 10 + fx + seed) % 3]!, fx, top - 14 - (fx % 2));
  }
}

function banner(cv: PixelCanvas, poleX: number, ratio: number, s: BrickStyle, letter: string, t: number, right: boolean, len: number): void {
  const poleTop = WALL_TOP - 4;
  outlined(cv, X.outline, (l) => {
    l.vline(poleX, poleTop, FLOOR - 1, P.metalLight);
    l.vline(poleX + 1, poleTop, FLOOR - 1, P.metal);
    l.rect(poleX - 1, poleTop - 2, 4, 2, P.accent);
  });
  const fy = Math.round(FLOOR - 16 - ratio * (FLOOR - 16 - poleTop - 2));
  const dir = right ? 1 : -1;
  const startX = right ? poleX + 2 : poleX - 1;
  outlined(cv, X.outline, (l) => {
    for (let i = 0; i < len; i++) {
      const wave = Math.round(Math.sin(t * 6 - i * 0.6) * 1.2 * (i / len));
      for (let j = 0; j < 10; j++) {
        const c = j === 0 ? s.light : j >= 8 ? s.dark : i < 2 ? s.light : s.base;
        l.set(startX + dir * i, fy + j + wave, c);
      }
    }
  });
  if (len >= textWidth(letter) + 3) drawText(cv, startX + dir * (len >> 1) - (textWidth(letter) >> 1), fy + 2 + Math.round(Math.sin(t * 6 - 4) * 0.6), letter, P.white);
}

export function drawCpuZoneHi(cv: PixelCanvas, ctx: DrawCtx): void {
  const wings = layoutWings(ctx.snap.cpu, GEO);
  const roomy = wings.length <= 2;
  // The moon sits top left; hide it when a header needs that space.
  courtyard(cv, ctx.t, roomy && wings.every((w) => w.pctSign));
  drawTextCentered(cv, W / 2, 14, "CPU FORTRESS", P.accent, { shadow: X.outline });

  for (const wing of wings) {
    const s = STYLE[wing.kind];
    const cl = wing.cluster;
    backWall(cv, wing.wall0, wing.wall1);

    const rows = LABEL_Y[wing.pctRows]!;
    wing.cores.forEach(({ core, index }, i) => {
      const pct = ctx.sm.get(`hi.core.${core.id}`, core.activePct, ctx.dt);
      const h = Math.max(4, Math.round((pct / 100) * MAX_H));
      const x = wing.start + i * wing.pitch;
      tower(cv, x, wing.w, h, wing.pitch - wing.w, s, ctx.t, core.id);
      const mid = x + wing.w / 2;
      drawTextCentered(cv, mid, rows.pct[(wing.firstRow + i) % wing.pctRows]!, busyLabel(wing, pct), pct > 85 ? P.lavaHi : P.white, { shadow: X.outline });
      if (i % wing.coreEvery === 0) drawTextCentered(cv, mid, rows.core, coreLabel(wing, index), P.stoneLight, { bg: P.stoneDeep });
    });

    // header text + banner
    const freq = ctx.sm.get(`hi.freq.${wing.label}`, cl?.freqMHz ?? 0, ctx.dt);
    const busy = ctx.sm.get(`hi.busy.${wing.label}`, cl?.activePct ?? 0, ctx.dt);
    const mid = roomy ? (wing.wall0 + wing.wall1) / 2 : (wing.slot0 + wing.slot1) / 2;
    const head = wingHeader(wing, roomy, freq, busy, "  ", (text, width) => textWidth(text) <= width - 3);
    drawTextCentered(cv, mid, 25, head.title, s.text, { shadow: X.outline });
    drawTextCentered(cv, mid, 35, head.sub, head.hasFreq ? P.white : P.dim, { shadow: X.outline });
    if (head.hasFreq) {
      banner(cv, wing.poleX, Math.min(1, freq / cl!.maxFreqMHz), s, wing.label, ctx.t, wing.flagRight, Math.min(14, wing.flagMax));
    }
  }

  drawHudHi(cv, ctx.snap);
  const pw = ctx.snap.power;
  drawHintHi(cv, "ESC BACK  Q QUIT", pw ? `CPU ${pw.cpuW.toFixed(1)}W  ANE ${pw.aneW.toFixed(1)}W` : "");
}
