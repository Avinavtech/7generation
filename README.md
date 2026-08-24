# Seven Generations Rental Income

A responsive marketing website for **Seven Generations Rental Income** — a
rental-property-investing brand built around the idea of creating passive
rental income and generational wealth ("think seven generations ahead").

## What's here

A fast, dependency-free static site:

| File | Purpose |
| --- | --- |
| `index.html` | Full single-page site (all sections). |
| `styles.css` | Design system, layout, and responsive rules. |
| `script.js` | Mobile nav, scroll reveals, animated stat counters, and demo lead form. |

### Sections
1. **Hero** — value proposition + rolling cash-flow visual and trust stats
2. **Trust bar** — social-proof strip
3. **How It Works** — 4-step investing process
4. **Why Rental Income** — four return drivers + the "seven-generation test" panel
5. **Properties** — sample deal cards
6. **Results** — animated portfolio stats
7. **Investor Stories** — testimonials
8. **FAQ** — accordions
9. **Get Started** — lead-capture form
10. **Footer** — navigation, contact, disclaimers

## Design

- **Type:** Fraunces (display) + Inter (UI), via Google Fonts
- **Palette:** deep forest green, warm sand/cream, muted gold accent
- No frameworks, no build step, fully responsive, reduced-motion aware

## Run locally

Just open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Notes

- The lead form is a front-end demo — wire it to your CRM, an email service,
  or a form endpoint (e.g. `action`/`fetch` to your backend) to capture leads.
- Property figures and stats are illustrative placeholders. Replace copy,
  numbers, contact details, and the domain in `mailto:`/`tel:` links before
  publishing.
- Content is a strong interpretation of the brand theme (the original
  reference page was not reachable from the build environment).
