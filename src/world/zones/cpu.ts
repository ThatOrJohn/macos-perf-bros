/**
 * CPU Fortress (DESIGN.md §7.3): one wing per CPU cluster (E, P, or E, P0,
 * P1, … on larger chips), one brick pillar per core. Pillar height = core
 * active % (0–100 → 1–25 px), flag height = that cluster's freq / max. Each
 * wing's header has its cluster's numbers. Layout and label rules: cpu-wings.ts.
 * Pillars above 85% catch fire. Without sudo there is no frequency data
 * (maxFreqMHz 0): the flag is hidden and the header reads NO SUDO · FREQ N/A.
 */
import { mix, type Color, type Frame, type PixelCanvas } from "../../engine/canvas.ts";
import { ditherGradientV, outlined } from "../../engine/paint.ts";
import { P } from "../../engine/palette.ts";
import type { Row } from "../../ui/table.ts";
import { cpuTotalPct, drawHint, drawHud, drawStars, fmtPct, hash, type DrawCtx } from "../common.ts";
import { fmtWatts } from "../power-plant.ts";
import { busyLabel, coreLabel, layoutWings, wingGroups, wingHeader, type WingGeometry } from "../cpu-wings.ts";
import type { CoreKind, Snapshot } from "../../core/snapshot.ts";

const FLOOR = 38;      // first floor pixel row
const MAX_H = 25;      // tallest pillar
const WALL_TOP = 9;

const GEO: WingGeometry = {
  width: 80,
  roomy: { pole: 3, left: 6, right: 4, pad: 1 },
  compact: { pole: 0, left: 5, right: 1, pad: 1 },
  tiny: { pole: 0, left: 1, right: 0, pad: 1 },
  gaps: [{ gap: 3, minW: 2 }, { gap: 1, minW: 1 }],
  maxW: 8,
  minPitch: 2,
  minSlot: 24,
  textW: (chars) => chars + 1,
  coreSep: 0,
  maxPctRows: 2,
};

interface Brick { base: Color; light: Color; dark: Color }
const BRICK: Record<CoreKind, Brick> = {
  E: { base: P.eBrick, light: P.eBrickLight, dark: P.eBrickDark },
  P: { base: P.pBrick, light: P.pBrickLight, dark: P.pBrickDark },
};

function drawBackdrop(cv: PixelCanvas, t: number): void {
  ditherGradientV(cv, 0, 0, 80, FLOOR, [0x111630, 0x1b2347, 0x29356a, 0x3d4f88]);
  drawStars(cv, 14, t);
  // distant mountains
  for (let x = 0; x < 80; x++) {
    const h = 26 + Math.round(Math.abs(Math.sin(x * 0.07 + 0.5)) * -6 + Math.sin(x * 0.23) * 1.5);
    cv.rect(x, h, 1, FLOOR - h, mix(P.skyBot, P.hill, 0.55));
  }
  // stone floor
  for (let y = FLOOR; y < 46; y++) {
    for (let x = 0; x < 80; x++) {
      const mortar = (y - FLOOR) % 3 === 0 || (x + ((Math.floor((y - FLOOR) / 3) % 2) * 3)) % 6 === 0;
      cv.set(x, y, mortar ? P.stoneDeep : hash(x, y, 2) < 0.15 ? P.stoneLight : P.stone);
    }
  }
}

function drawWingWall(cv: PixelCanvas, x0: number, x1: number): void {
  cv.rect(x0, WALL_TOP, x1 - x0 + 1, FLOOR - WALL_TOP, P.stoneDeep);
  for (let x = x0; x <= x1; x += 2) cv.set(x, WALL_TOP - 1, P.stoneDeep);
  // faint brick lines on the back wall
  for (let y = WALL_TOP + 2; y < FLOOR; y += 3) {
    for (let x = x0; x <= x1; x++) if ((x + y) % 7 !== 0) cv.set(x, y, mix(P.stoneDeep, P.stoneDark, 0.35));
  }
}

function drawPillar(cv: PixelCanvas, x: number, w: number, h: number, b: Brick, t: number, seed: number): void {
  const top = FLOOR - h;
  for (let y = top; y < FLOOR; y++) {
    const row = FLOOR - 1 - y;
    for (let xx = 0; xx < w; xx++) {
      const mortar = row % 3 === 2 || (xx + (Math.floor(row / 3) % 2) * 2) % 4 === 3;
      let c: Color = mortar ? b.dark : b.base;
      if (xx === 0 && !mortar) c = b.light;
      if (xx === w - 1) c = b.dark;
      cv.set(x + xx, y, c);
    }
  }
  // cap with crenels
  cv.hline(x, x + w - 1, top, b.light);
  for (let xx = 0; xx < w; xx += 2) cv.set(x + xx, top - 1, b.light);

  // on fire above 85%
  const heat = (h / MAX_H - 0.85) / 0.15;
  if (heat > 0) {
    for (let xx = 0; xx < w; xx++) {
      const flick = hash(xx, Math.floor(t * 12), seed);
      const fh = Math.round(1 + heat * 3 * flick);
      for (let k = 0; k < fh; k++) cv.set(x + xx, top - 2 - k, k === 0 ? P.lava : flick > 0.5 ? P.lavaHi : P.ember);
    }
  }
}

function drawFlag(cv: PixelCanvas, poleX: number, ratio: number, b: Brick, t: number, facingRight: boolean, len: number): void {
  const poleTop = WALL_TOP - 3;
  cv.vline(poleX, poleTop, FLOOR - 1, P.metalLight);
  cv.set(poleX, poleTop - 1, P.accent);
  const fy = Math.round(FLOOR - 5 - ratio * (FLOOR - 5 - poleTop));
  const wave = Math.floor(t * 4) % 2;
  const dir = facingRight ? 1 : -1;
  for (let i = 1; i <= len; i++) {
    const off = (i + wave) % 2;
    cv.set(poleX + dir * i, fy + off, b.base);
    cv.set(poleX + dir * i, fy + 1 + off, i < 3 ? b.light : b.base);
    cv.set(poleX + dir * i, fy + 2 + off, b.dark);
  }
}

export function drawCpuZone(f: Frame, ctx: DrawCtx): void {
  const cv = f.canvas;
  drawBackdrop(cv, ctx.t);
  f.centered(40, 1, "CPU FORTRESS", P.accent, undefined, true);

  const wings = layoutWings(ctx.snap.cpu, GEO);
  const roomy = wings.length <= 2;
  for (const wing of wings) {
    const b = BRICK[wing.kind];
    const cl = wing.cluster;
    drawWingWall(cv, wing.wall0, wing.wall1 - 1);

    wing.cores.forEach(({ core, index }, i) => {
      const pct = ctx.sm.get(`cpu.core.${core.id}`, core.activePct, ctx.dt);
      const h = Math.max(1, Math.round((pct / 100) * MAX_H));
      const x = wing.start + i * wing.pitch;
      outlined(cv, 0x0b0d18, (l) => drawPillar(l, x, wing.w, h, b, ctx.t, core.id));
      const mid = x + wing.w / 2;
      // one row: text row 21; staggered: rows 20 and 21. Core numbers on row 22.
      const row = wing.pctRows === 1 ? 21 : 20 + ((wing.firstRow + i) % wing.pctRows);
      const pl = busyLabel(wing, pct).padStart(wing.pctSign ? 4 : 3);
      f.centered(mid, row, pl, pct > 85 ? P.lavaHi : P.white, P.stoneDeep, pct > 85);
      if (i % wing.coreEvery === 0) {
        const name = coreLabel(wing, index);
        f.centered(mid, 22, wing.pitch >= name.length + 2 ? ` ${name} ` : name, P.stoneLight, P.stoneDeep);
      }
    });

    // flag + cluster text
    const freq = ctx.sm.get(`cpu.freq.${wing.label}`, cl?.freqMHz ?? 0, ctx.dt);
    const busy = ctx.sm.get(`cpu.cl.${wing.label}`, cl?.activePct ?? 0, ctx.dt);
    const mid = roomy ? (wing.wall0 + wing.wall1 - 1) / 2 : (wing.slot0 + wing.slot1) / 2;
    const head = wingHeader(wing, roomy, freq, busy, " · ", (text, width) => text.length < width);
    if (head.hasFreq) drawFlag(cv, wing.poleX, Math.min(1, freq / cl!.maxFreqMHz), b, ctx.t, wing.flagRight, Math.min(5, wing.flagMax));
    f.centered(mid, 3, head.title, b.light, undefined, true);
    f.centered(mid, 4, head.sub, head.hasFreq ? P.white : P.dim);
  }

  drawHud(f, ctx.snap);
  const pw = ctx.snap.power;
  drawHint(f, "esc back  q quit", pw ? `CPU ${pw.cpuW.toFixed(1)}W  ANE ${pw.aneW.toFixed(1)}W` : "");
}

export function tableRows(snap: Snapshot): Row[] {
  const rows: Row[] = [snap.cpu?.cores.length ? ["CPU BUSY", fmtPct(cpuTotalPct(snap)), P.hudFg] : ["CPU BUSY", "N/A", P.dim]];
  const groups = wingGroups(snap.cpu).filter((g) => g.cluster || g.cores.length);
  for (const { kind, label, cluster, cores } of groups) {
    const kindName = kind === "E" ? "EFFICIENCY" : "PERFORMANCE";
    const name = groups.filter((g) => g.kind === kind).length > 1 ? `${kindName} ${label}` : kindName;
    const freq = cluster?.maxFreqMHz ? `${Math.round(cluster.freqMHz)}/${cluster.maxFreqMHz} MHZ` : "N/A";
    rows.push([`${name} CLOCK`, freq, freq === "N/A" ? P.dim : P.hudFg]);
    if (cluster) rows.push([`${name} BUSY`, fmtPct(cluster.activePct), P.hudFg]);
    for (const { core, index } of cores) {
      rows.push([`CORE ${core.kind}${index} BUSY`, fmtPct(core.activePct), core.activePct > 85 ? P.lavaHi : P.hudFg]);
    }
  }
  if (snap.power) {
    rows.push(["CPU POWER", fmtWatts(snap.power.cpuW), P.hudFg], ["ANE POWER", fmtWatts(snap.power.aneW), P.hudFg]);
  }
  return rows;
}
