/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#0a0d14",
        surface: "#121824",
        "surface-border": "#1e293b",
        brand: "#3b82f6",
        "brand-glow": "rgba(59, 130, 246, 0.15)",
        status: {
          up: "#10b981",
          down: "#ef4444",
          degraded: "#f59e0b",
        },
      },
      fontFamily: {
        sans: ["Inter", "sans-serif"],
      },
    },
  },
  plugins: [],
};
