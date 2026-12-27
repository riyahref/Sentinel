/** Colours are the variables in src/app/globals.css. */
const colour = (name) => `var(--${name})`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: colour("canvas"),
        surface: colour("surface"),
        sunken: colour("sunken"),
        line: colour("line"),
        edge: colour("edge"),
        ink: colour("ink"),
        muted: colour("muted"),
        accent: { DEFAULT: colour("accent"), ink: colour("accent-ink"), soft: colour("accent-soft"), on: colour("on-accent") },
        ok: { DEFAULT: colour("ok"), fill: colour("ok-fill") },
        warn: { DEFAULT: colour("warn"), fill: colour("warn-fill"), soft: colour("warn-soft") },
        bad: { DEFAULT: colour("bad"), fill: colour("bad-fill"), soft: colour("bad-soft") },
      },
      borderRadius: { DEFAULT: "3px", md: "4px", lg: "6px" },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "Cascadia Mono", "Segoe UI Mono", "SF Mono", "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
