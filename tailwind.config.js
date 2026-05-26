/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        mono: ['"JetBrains Mono"', '"Fira Code"', "ui-monospace", "Menlo", "monospace"],
      },
      colors: {
        // Subtle dark game palette.
        bg: "#0a0e14",
        panel: "#11161d",
        edge: "#1c2530",
        ink: "#d3d8de",
        muted: "#7b8794",
        accent: "#7dd3fc",
        danger: "#ef4444",
        success: "#22c55e",
        warn: "#f59e0b",
      },
    },
  },
  plugins: [],
};
