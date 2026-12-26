// Text must stay readable in both themes: WCAG AA asks for a contrast of 4.5.
import { describe, expect, it } from "vitest";
import css from "../src/ui/styles.css?raw";

const block = (from: string) => {
  const start = css.indexOf("{", css.indexOf(from));
  return Object.fromEntries([...css.slice(start, css.indexOf("}", start)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
};
const light = block(":root {");
const dark = { ...light, ...block(':root[data-theme="dark"]') };
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe.each([
  ["light", light],
  ["dark", dark],
])("%s theme", (_, t) => {
  for (const ink of ["ink", "ink-2", "ink-3", "accent-text", "good-ink", "critical-ink"])
    for (const on of ["page", "surface", "surface-2"]) it(`${ink} on ${on}`, () => expect(contrast(t[ink], t[on])).toBeGreaterThanOrEqual(4.5));
  for (const fill of ["accent-fill", "good-fill", "critical-fill"]) it(`white on ${fill}`, () => expect(contrast("#ffffff", t[fill])).toBeGreaterThanOrEqual(4.5));
});

it("the dark theme is the same whether the system or the visitor chose it", () => {
  expect(Object.keys(dark).length).toBeGreaterThan(20);
  expect(block(':root:where(:not([data-theme="light"]))')).toEqual(block(':root[data-theme="dark"]'));
});
