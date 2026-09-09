/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        geist: ['Geist', 'sans-serif'],
      },
      // Enables the `bg-black/98` overlay used by the mobile menu.
      opacity: {
        98: '0.98',
      },
    },
  },
  plugins: [],
};
