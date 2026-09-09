# Foldcraft

Fullscreen hero landing page for the Foldcraft creative studio — a single
viewport-height section with a looping background video, a responsive navbar
with a full-screen mobile menu, and staggered-animated hero text.

## Stack

- React 18 + Vite
- Tailwind CSS 3
- lucide-react icons (`ArrowRight`, `Menu`, `X`)
- Geist (Google Fonts, weights 300–700)

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Document shell + Geist font `<link>` |
| `src/components/Hero.jsx` | Navbar, mobile menu, video background, hero content |
| `src/index.css` | Tailwind layers, reset, font smoothing, `fadeSlideUp` keyframes |
| `tailwind.config.js` | `font-geist` family and the `98` opacity step for `bg-black/98` |

## Run locally

```bash
npm install
npm run dev      # dev server
npm run build    # production build to dist/
npm run preview  # serve the build
```

## Notes

- The background video is loaded from a remote CDN URL; it plays muted,
  looped, and inline, and sits behind all content with `object-position`
  set to `70% center`.
- Hero text enters with staggered `fadeSlideUp` animations (0.2s badge,
  0.4s heading, 0.7s paragraph, 0.9s CTA).
