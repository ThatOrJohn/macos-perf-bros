import { expect, spyOn, test } from "bun:test";
import { loadNdjsonReplay } from "../src/core/recorder.ts";
import type { CoreKind, CpuReading, Snapshot } from "../src/core/snapshot.ts";
import type { Frame } from "../src/engine/canvas.ts";
import * as font from "../src/engine/font5x7.ts";
import { P } from "../src/engine/palette.ts";
import { kindBusyPct } from "../src/world/common.ts";
import { Game } from "../src/world/game.ts";
import { wingGroups } from "../src/world/cpu-wings.ts";

const idle = (await loadNdjsonReplay("fixtures/scenarios/idle.ndjson")).at(0);
const maxChip = (await loadNdjsonReplay("fixtures/scenarios/max-chip.ndjson")).at(10);

type Spec = [name: string, cores: number][];
const CHIPS: Record<string, Spec> = {
  "M1 (4+4)": [["E", 4], ["P", 4]],
  "M3 Pro (6+6)": [["E", 6], ["P", 6]],
  "M1 Pro (2+4+4)": [["E", 2], ["P0", 4], ["P1", 4]],
  "M4 Max (4+5+5)": [["E", 4], ["P0", 5], ["P1", 5]],
  "M4 Max (4+6+6)": [["E", 4], ["P0", 6], ["P1", 6]],
  "no E-cluster (6+6+6)": [["S", 6], ["P0", 6], ["P1", 6]],
  "M1 Ultra (2+2+4×4)": [["E0", 2], ["P0", 4], ["P1", 4], ["E1", 2], ["P2", 4], ["P3", 4]],
  "M3 Ultra (4+4+6×4)": [["E0", 4], ["P0", 6], ["P1", 6], ["E1", 4], ["P2", 6], ["P3", 6]],
};

function chip(spec: Spec, pct: number, sudo = true): Snapshot {
  let id = 0;
  const kindOf = (name: string): CoreKind => (name.startsWith("E") ? "E" : "P");
  // Without sudo hostcpu.ts reports one merged cluster per kind.
  const merged = (["E", "P"] as const)
    .map((k): [string, number] => [k, spec.filter(([n]) => kindOf(n) === k).reduce((s, [, n]) => s + n, 0)])
    .filter(([, n]) => n);
  const list = sudo ? spec : merged;
  const cpu: CpuReading = {
    clusters: list.map(([name], i) => ({
      name: `${name}-Cluster`, kind: kindOf(name), freqMHz: sudo ? 4000 + i : 0, maxFreqMHz: sudo ? 4512 : 0, activePct: pct,
    })),
    cores: list.flatMap(([name, n]) => Array.from({ length: n }, () => ({
      id: id++, kind: kindOf(name), cluster: `${name}-Cluster`, freqMHz: 0, activePct: pct,
    }))),
  };
  return { ...idle, cpu, ...(sudo ? {} : { privileged: false, power: undefined }) };
}

interface Box { text: string; x0: number; x1: number; y0: number; y1: number }

function drawLo(snap: Snapshot): { frame: Frame; boxes: Box[] } {
  const g = new Game();
  g.key("1");
  g.draw(snap, 0, 0);
  const frame = g.draw(snap, 1, 1);
  return { frame, boxes: frame.texts.map((r) => ({ text: r.text, x0: r.col, x1: r.col + r.text.length, y0: r.row, y1: r.row + 1 })) };
}

function drawHi(snap: Snapshot): Box[] {
  const boxes: Box[] = [];
  const real = font.drawTextCentered;
  const spy = spyOn(font, "drawTextCentered").mockImplementation((cv, cx, y, text, color, opts) => {
    const w = font.textWidth(text);
    const x0 = Math.round(cx - w / 2);
    boxes.push({ text, x0, x1: x0 + w, y0: y, y1: y + font.GLYPH_H });
    font.drawText(cv, x0, y, text, color, opts);
  });
  try {
    const g = new Game();
    g.key("1");
    g.drawHi(snap, 0, 0);
    boxes.length = 0;
    g.drawHi(snap, 1, 1);
  } finally {
    spy.mockRestore();
    expect(font.drawTextCentered).toBe(real);
  }
  return boxes;
}

function expectClean(boxes: Box[], w: number, h: number): void {
  for (const [i, a] of boxes.entries()) {
    expect([a.text, a.x0 >= 0 && a.x1 <= w && a.y1 <= h]).toEqual([a.text, true]);
    for (const b of boxes.slice(i + 1)) {
      const overlap = a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      expect([a.text, b.text, overlap]).toEqual([a.text, b.text, false]);
    }
  }
}

for (const [name, spec] of Object.entries(CHIPS)) {
  for (const sudo of [true, false]) {
    test(`CPU Fortress labels never overlap: ${name}${sudo ? "" : ", no sudo"}`, () => {
      const cores = spec.reduce((s, [, n]) => s + n, 0);
      for (const pct of [0, 7, 55, 100]) {
        const snap = chip(spec, pct, sudo);
        const hi = drawHi(snap);
        const { boxes: lo } = drawLo(snap);
        expectClean(hi, 320, 181);
        expectClean(lo, 80, 24);
        if (pct < 32) continue; // could be mistaken for a core number
        const isBusy = ({ text }: Box) => new RegExp(`^ *${pct}%?$`).test(text);
        expect(hi.filter((b) => b.y0 >= 150 && b.y0 < 170 && isBusy(b))).toHaveLength(cores);
        expect(lo.filter((b) => (b.y0 === 20 || b.y0 === 21) && isBusy(b))).toHaveLength(cores);
        if (!sudo) continue;
        for (const boxes of [hi, lo]) {
          for (const [i, [label]] of spec.entries()) {
            expect(boxes.some(({ text }) => text.includes(String(4000 + i)))).toBe(true);
            if (spec.length > 2) expect(boxes.some(({ text }) => text.startsWith(`${label} `) && text.endsWith(`${pct}%`))).toBe(true);
          }
        }
      }
    });
  }
}

test("each P-cluster has its own header, flag and table rows", () => {
  const { frame, boxes } = drawLo(maxChip);
  const texts = boxes.map(({ text }) => text);
  for (const text of ["E ×4 BUSY 70%", "P0 ×6 BUSY 100%", "P1 ×6 BUSY 45%", "4056/4056 MHz", "2434/4056 MHz"]) expect(texts).toContain(text);
  // P0's flag flies at the top of its pole, P1's lower down.
  const flagTop = (pole: number) => {
    for (let y = 0; y < 38; y++) if (frame.canvas.get(pole + 1, y) === P.pBrick) return y;
    return -1;
  };
  expect(flagTop(27)).toBeGreaterThan(0);
  expect(flagTop(53)).toBeGreaterThan(flagTop(27) + 5);

  const g = new Game();
  g.key("1");
  g.key("b");
  const pages = [g.draw(maxChip, 1, 0).texts.map((r) => r.text)];
  g.key("pagedown");
  pages.push(g.draw(maxChip, 1, 0).texts.map((r) => r.text));
  for (const row of ["EFFICIENCY CLOCK", "PERFORMANCE P0 CLOCK", "PERFORMANCE P1 CLOCK", "PERFORMANCE P1 BUSY", "CORE P11 BUSY"]) {
    expect(pages.flat()).toContain(row);
  }
});

test("wings: E first, cores numbered across clusters, placeholders only without data", () => {
  const groups = wingGroups(chip(CHIPS["M1 Ultra (2+2+4×4)"]!, 5).cpu);
  expect(groups.map((g) => g.label)).toEqual(["E0", "E1", "P0", "P1", "P2", "P3"]);
  expect(groups[1]!.cores.map((c) => c.index)).toEqual([2, 3]);
  expect(groups[5]!.cores.map((c) => c.index)).toEqual([12, 13, 14, 15]);
  expect(wingGroups(undefined).map((g) => g.label)).toEqual(["E", "P"]);
  // cores without a matching cluster entry still get a wing
  const core = { id: 0, kind: "E" as const, cluster: "E-Cluster", freqMHz: 0, activePct: 50 };
  expect(wingGroups({ clusters: [], cores: [core] })).toMatchObject([{ label: "E", cores: [{ index: 0 }] }]);
});

test("overworld castle smoke follows every cluster of a kind, not just the first", () => {
  const cpu = maxChip.cpu!;
  const load = (p0: number, p1: number): Snapshot => ({
    ...maxChip,
    cpu: { ...cpu, clusters: cpu.clusters.map((c) => ({ ...c, activePct: c.name === "P0-Cluster" ? p0 : c.name === "P1-Cluster" ? p1 : 0 })) },
  });
  expect(kindBusyPct(load(0, 100), "P")).toBe(50);
  expect(kindBusyPct(load(0, 100), "E")).toBe(0);
  expect(kindBusyPct({ ...maxChip, cpu: undefined }, "P")).toBe(0);
  // weighted by core count: 2 cores at 100% and 6 at 0%
  const uneven = chip([["P0", 2], ["P1", 6]], 0);
  uneven.cpu!.clusters[0]!.activePct = 100;
  expect(kindBusyPct(uneven, "P")).toBe(25);

  const lo = (s: Snapshot) => [...new Game().draw(s, 1, 0).canvas.px];
  const hi = (s: Snapshot) => [...new Game().drawHi(s, 1, 0).px];
  for (const px of [lo, hi]) {
    expect(px(load(0, 100))).not.toEqual(px(load(0, 0)));
    expect(px(load(0, 100))).toEqual(px(load(100, 0)));
  }
});
