/**
 * CPU Fortress layout shared by both renderers: one wing per reported cluster
 * (M1: E, P; Pro/Max: E, P0, P1; Ultra: more), one tower per core.
 *
 * Two wings keep the roomy look. More wings share the width evenly. As towers
 * get closer together the busy % labels stagger over several rows, then lose
 * their % sign, and core numbers lose their letter, then skip, so that labels
 * never overlap.
 */
import type { CoreKind, CpuCluster, CpuCore, CpuReading } from "../core/snapshot.ts";
import { fmtPct } from "./common.ts";

export interface WingGroup {
  /** Cluster name without the "-Cluster" suffix: "E", "P", "P0", … */
  label: string;
  kind: CoreKind;
  cluster?: CpuCluster;
  /** `index` counts cores of the same kind across clusters, as in the table view. */
  cores: { core: CpuCore; index: number }[];
}

/** Wings in display order: efficiency first, then as reported. */
export function wingGroups(cpu: CpuReading | undefined): WingGroup[] {
  const groups = new Map<string, WingGroup>();
  const group = (name: string, kind: CoreKind, cluster?: CpuCluster) => {
    let g = groups.get(name);
    if (!g) groups.set(name, (g = { label: name.replace(/-?cluster$/i, "") || kind, kind, cluster, cores: [] }));
    return g;
  };
  for (const cl of cpu?.clusters ?? []) group(cl.name, cl.kind, cl);
  const count = { E: 0, P: 0 };
  for (const core of cpu?.cores ?? []) group(core.cluster, core.kind).cores.push({ core, index: count[core.kind]++ });
  if (!groups.size) for (const kind of ["E", "P"] as const) group(kind, kind);
  const all = [...groups.values()];
  return [...all.filter((g) => g.kind === "E"), ...all.filter((g) => g.kind === "P")];
}

/** Offsets inside a wing's slot, in canvas pixels. `pad` is the wall's inner margin. */
interface Margins { pole: number; left: number; right: number; pad: number }

export interface WingGeometry {
  width: number;
  /** For one or two wings, for three or four, and for more. */
  roomy: Margins;
  compact: Margins;
  tiny: Margins;
  /** Tower gaps to try, widest first, each with the narrowest tower it's worth. */
  gaps: readonly { gap: number; minW: number }[];
  maxW: number;
  /** Narrowest tower + gap, and narrowest roomy slot that fits its header. */
  minPitch: number;
  minSlot: number;
  /** Horizontal room a label of n characters needs, including separation. */
  textW: (chars: number) => number;
  /** Extra room between core numbers, which share one row. */
  coreSep: number;
  maxPctRows: number;
}

export interface WingLayout extends WingGroup {
  /** Slot [slot0, slot1) and back wall [wall0, wall1). */
  slot0: number;
  slot1: number;
  wall0: number;
  wall1: number;
  poleX: number;
  /** The flag flies right from a left-hand pole, or left from a right-hand one. */
  flagRight: boolean;
  /** Longest flag that stays clear of the towers (unlimited in roomy wings). */
  flagMax: number;
  /** Left edge of the first tower, tower width, and distance between towers. */
  start: number;
  w: number;
  pitch: number;
  /**
   * Busy labels cycle over this many rows, starting at `firstRow` so the cycle
   * runs on from the previous wing. `pctSign` false = bare number. The row count
   * and sign are the same in every wing.
   */
  pctRows: number;
  firstRow: number;
  pctSign: boolean;
  /** Every nth core is numbered; `coreLetter` = "P0" rather than "0". */
  coreEvery: number;
  coreLetter: boolean;
}

export function layoutWings(cpu: CpuReading | undefined, geo: WingGeometry): WingLayout[] {
  const groups = wingGroups(cpu);
  const k = groups.length;
  const roomy = k <= 2;
  const m = roomy ? geo.roomy : k <= 4 ? geo.compact : geo.tiny;

  // Equal slots, unless a wing needs more than its share (24 P-cores without sudo).
  const needs = groups.map((g) =>
    Math.max(roomy ? geo.minSlot : 0, m.left + m.right + 2 * m.pad + g.cores.length * geo.minPitch));
  const equal = Math.floor(geo.width / k);
  const total = needs.reduce((a, b) => a + b, 0);
  const slots = needs.map((n) => (Math.max(...needs) <= equal ? equal : Math.floor((n / total) * geo.width)));
  let x = Math.floor((geo.width - slots.reduce((a, b) => a + b, 0)) / 2);

  const placed = groups.map((g, i) => {
    const slot0 = x;
    const slot1 = (x += slots[i]!);
    const mirrored = k === 2 && i === 1;
    const wall0 = slot0 + (mirrored ? m.right : m.left);
    const wall1 = slot1 - (mirrored ? m.left : m.right);
    const poleX = mirrored ? slot1 - 1 - m.pole : slot0 + m.pole;

    const n = Math.max(1, g.cores.length);
    const span = wall1 - wall0 - 2 * m.pad;
    const widthAt = (gap: number) => Math.floor((span - gap * (n - 1)) / n);
    const { gap } = geo.gaps.find((o) => widthAt(o.gap) >= o.minW) ?? geo.gaps.at(-1)!;
    const w = Math.max(1, Math.min(geo.maxW, widthAt(gap)));
    const pitch = w + gap;
    const start = wall0 + m.pad + Math.floor((span - (pitch * n - gap)) / 2);

    const digits = String(Math.max(0, ...g.cores.map((c) => c.index))).length;
    // With several clusters of a kind "P0" names a cluster, so cores get bare numbers.
    const coreLetter = roomy && pitch >= geo.textW(digits + 1) + geo.coreSep;

    return {
      ...g, slot0, slot1, wall0, wall1, poleX, flagRight: !mirrored,
      flagMax: roomy ? Infinity : Math.max(1, start - poleX - 1),
      start, w, pitch,
      coreLetter, coreEvery: coreLetter ? 1 : Math.ceil((geo.textW(digits) + geo.coreSep) / pitch),
    };
  });

  const tightest = Math.min(...placed.filter((p) => p.cores.length > 1).map((p) => p.pitch));
  const rowsFor = (chars: number) => Math.max(1, Math.ceil(geo.textW(chars) / tightest));
  const pctSign = rowsFor(4) <= geo.maxPctRows;
  const pctRows = Math.min(geo.maxPctRows, rowsFor(pctSign ? 4 : 3));
  let before = 0;
  return placed.map((p) => {
    const firstRow = before % pctRows;
    before += p.cores.length;
    return { ...p, pctRows, pctSign, firstRow };
  });
}

export const coreLabel = (wing: WingLayout, index: number) => (wing.coreLetter ? `${wing.kind}${index}` : String(index));
export const busyLabel = (wing: WingLayout, pct: number) => (wing.pctSign ? fmtPct(pct) : String(Math.round(pct)));

/**
 * The two header lines. `freq` and `busy` are the eased cluster readings,
 * `sep` goes between them, and `fits` says whether a string fits a width. Choices are made with the widest
 * possible numbers so the wording doesn't flip as values change.
 */
export function wingHeader(
  wing: WingLayout, roomy: boolean, freq: number, busy: number, sep: string,
  fits: (text: string, width: number) => boolean,
): { title: string; sub: string; hasFreq: boolean } {
  const width = wing.slot1 - wing.slot0;
  const n = wing.cores.length;
  const max = Math.round(wing.cluster?.maxFreqMHz ?? 0);
  const hasFreq = max > 0;
  const mhz = Math.round(freq);
  if (roomy) {
    const name = wing.kind === "E" ? "EFFICIENCY" : "PERFORMANCE";
    return {
      title: `${name} ×${n}${wing.pctSign ? "" : " · BUSY %"}`,
      sub: hasFreq ? `${mhz}/${max} MHz${sep}busy ${fmtPct(busy)}` : "NO SUDO · FREQ N/A",
      hasFreq,
    };
  }
  const title = (pct: string) => `${wing.label} ×${n} BUSY ${pct}`;
  return {
    title: fits(title("100%"), width) ? title(fmtPct(busy)) : `${wing.label} ${fmtPct(busy)}`,
    sub: !hasFreq ? "FREQ N/A" : fits(`${max}/${max} MHz`, width) ? `${mhz}/${max} MHz` : `${mhz} MHz`,
    hasFreq,
  };
}
