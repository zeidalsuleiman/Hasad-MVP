/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      keyframes: {
        "pulse-ring": {
          "0%, 100%": { transform: "scale(1)", opacity: "1" },
          "50%": { transform: "scale(1.15)", opacity: "0.7" },
        },
        "drip": {
          "0%, 100%": { transform: "translateY(0) scale(1)", opacity: "1" },
          "40%": { transform: "translateY(4px) scale(0.92)", opacity: "0.8" },
          "70%": { transform: "translateY(-2px) scale(1.06)", opacity: "1" },
        },
        "draw-check": {
          "0%": { strokeDashoffset: "60" },
          "100%": { strokeDashoffset: "0" },
        },
        "pop-in": {
          "0%": { transform: "scale(0.85) translateY(16px)", opacity: "0" },
          "100%": { transform: "scale(1) translateY(0)", opacity: "1" },
        },
        "progress-shine": {
          "0%": { backgroundPosition: "-200% center" },
          "100%": { backgroundPosition: "200% center" },
        },
      },
      animation: {
        "pulse-ring": "pulse-ring 1.6s ease-in-out infinite",
        "drip": "drip 1.8s ease-in-out infinite",
        "draw-check": "draw-check 0.55s ease-out forwards",
        "pop-in": "pop-in 0.35s cubic-bezier(0.34,1.56,0.64,1) forwards",
        "progress-shine": "progress-shine 2s linear infinite",
        "spin-slow": "spin 2.4s linear infinite",
      },
    },
  },
  plugins: [],
};
