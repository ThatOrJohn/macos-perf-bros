/**
 * Battery parsing for `pmset -g batt` (unprivileged). powermetrics isn't used:
 * its `battery.percent_charge` is 0, not missing, on Macs without a battery.
 */
import type { BatteryReading } from "../core/snapshot.ts";

/**
 * ` -InternalBattery-0 (id=123)\t82%; discharging; 5:12 remaining present: true`
 * → reading. Undefined on a Mac without a battery (only the header line).
 * External UPS lines are ignored. Throws if the output isn't pmset's, so a
 * failed poll can't be mistaken for "no battery".
 */
export function parseBattery(text: string): BatteryReading | undefined {
  if (!text.includes("Now drawing from")) throw new Error("unexpected pmset output");
  const line = text.split("\n").find((l) => l.includes("InternalBattery"));
  if (!line || /present: false/.test(line)) return undefined;
  const m = /(\d+)%;\s*([^;]+)/.exec(line);
  if (!m) throw new Error("unexpected pmset battery line");
  // Other states: "discharging", "charged", "AC attached" (plugged in, not charging).
  const charging = /^(charging|finishing charge)\b/.test(m[2]!.trim());
  return { pct: Math.min(100, Number(m[1])), charging };
}
