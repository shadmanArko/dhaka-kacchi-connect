# Design system (colours, type, logo)

The website follows the **Dhaka Kacchi brand toolkit**, a separate private
repo: [`shadmanArko/dk-brandtoolkit`](https://github.com/shadmanArko/dk-brandtoolkit).
That repo is the source of truth; this site implements it. When the two
disagree, the toolkit wins. The toolkit's own precedence is
`brand-decisions.json` > `tokens.json` > `brand.md`.

Read `brand.md` there before any visual or copy change. Its self-check list
at the end is a good review checklist for frontend PRs.

## Colours

All colours are CSS variables on `:root` in [src/styles.css](../src/styles.css),
named exactly as in the toolkit (`--charcoal`, `--dum-black`, `--ember`,
`--gold`, `--steam-gold`, `--pot-gold`, `--deep-ghee`, `--cream`, `--ivory`,
`--smoke`, `--smoke-dark`, `--maroon`, `--error`). They are exposed to
Tailwind as `bg-charcoal`, `text-smoke`, `border-gold` and so on, so any class
can be checked directly against the toolkit's colour table.

- **Handi Charcoal is the page background everywhere.** Dum Black is for
  alternate sections and the footer; Ember is for raised surfaces (cards,
  inputs).
- **Text pairs must come from the toolkit's allowed-pairs table**
  (`brand.md` section 5). The ones that matter on this dark site: cream or gold
  on charcoal/ember/dum-black, smoke for secondary text, charcoal on gold for
  buttons. Never cream on gold, and never maroon as text on charcoal.
- **Never add a colour** that isn't a toolkit token, and never use a tint or
  shade of one. The only opacity use is the gold hairline (`--line`, 25%) and
  the control border (`--line-strong`, 60%, for WCAG 1.4.11).
- **There is no light theme.** The toolkit decision `color-core` makes
  charcoal the one brand background. The light tokens (ivory, deep-ghee,
  smoke-dark) exist for print and email, not for a website theme.

## Type

Fonts are self-hosted woff2 files in [src/assets/fonts/](../src/assets/fonts/).
The Cormorant files are cut from the toolkit's full variable TTFs: subset to
Latin, with the weight axis limited to 400–600 (details in the `@font-face`
comment in `styles.css`).

| Use | Class |
|---|---|
| Headlines | `font-serif font-semibold` (600) |
| Subheads, dish names, card/dialog titles | `font-serif font-medium` (500) |
| Gold emphasis word inside a headline, quotes | `font-serif italic font-normal` (400 italic) |
| Body | DM Sans 400 (the `body` default) |
| Eyebrows / small labels | `text-xs font-medium uppercase tracking-[0.2em]` |
| Buttons | `text-sm font-medium uppercase tracking-[0.15em]` |
| Prices | DM Sans 500 (`font-sans font-medium`) |

Never use `font-light` (300); the font files don't contain it. Never use
Cormorant at 400 upright. A weight outside a file's range gets faked by the
browser, so ship a new font file before using it.

## Logo

The official SVGs are committed **unchanged** in
[src/assets/brand/](../src/assets/brand/). Never edit them by hand. To update
the logo, copy newer files from the toolkit's `assets/logo/`.

- **Header and footer** use `dk-logo-primary-gold.svg` directly. The full logo
  is never shown under 120 px wide, and it needs clear space equal to the
  height of its "D". That's why the header is tall (112/120 px) at the top of
  the page. The scrolled 64 px header switches to `dk-icon-gold.svg`, the
  **full** handi icon, as the toolkit requires whenever the words are dropped.
- **Raster copies** (favicons, `public/og-image.jpg`, `public/email-logo.png`)
  are generated from the SVGs by
  [scripts/images/build-logo.mjs](../scripts/images/build-logo.mjs). Re-run
  `bun run images:logo` after replacing an SVG, and commit the outputs.
- Never put the logo in a circle or badge, and never add opacity, glow,
  shadow or recolouring.

## Icons

- **Brand icons:** [BrandIcon.tsx](../src/components/ui/BrandIcon.tsx) holds the
  toolkit's 17 line icons, copied 1:1 (24px, 1.5px stroke, `currentColor`).
  Use `<BrandIcon name="clock" />` etc. **No emoji anywhere on the site**; the
  toolkit allows them only in social captions.
- **Social platform marks:** [SocialIcon.tsx](../src/components/ui/SocialIcon.tsx),
  path data from simple-icons (CC0). They are always drawn in a single colour,
  never in the platforms' own colours or gradients.
- Lucide is only for plain interface controls the toolkit has no icon for
  (menu, close, show password, retry), at `strokeWidth={1.5}`.

## Social profiles

[`socialProfiles` in site.ts](../src/content/site.ts) is the one list. It drives
the home page's social grid, the icon row in every page's footer, and the
structured data's `sameAs`. Clicks send `social_click` with `platform` and
`placement`.

## Photos

Real Dhaka Kacchi photos only, from the toolkit's `assets/photos/` (never stock,
never AI-made food). Masters live in `assets-src/` and `bun run images:build`
makes the variants (see [scripts/images/build-images.mjs](../scripts/images/build-images.mjs)).

## Copy

Every customer-facing string is in `src/locales/translations.csv`. Before
changing copy, check `brand.md` sections 3.3 (words), 3.4 (spelling) and 3.9
(legal), plus the owner rulings recorded below.

- **Spelling:** Kacchi Biryani, Mutton Kacchi Biryani, Shahi Borhani,
  Tok-Jhal-Mishti Chutney, Old Dhaka / Alt-Dhaka, "Friday 18:00" /
  "Freitag, 18:00 Uhr", "Free pickup at Leopoldplatz, Berlin-Wedding". The
  exact pickup spot (Müllerstraße 25) appears only in the order confirmation.
- **Tagline and promise, word for word:** "A piece of Old Dhaka in Berlin." /
  "Ein Stück Alt-Dhaka in Berlin.", and "One pot. One Saturday. No shortcuts."
  The promise stays in English in German too; no German version is approved.
- **German uses Sie** on the website.
- **No superlatives, no comparisons with other kitchens** (UWG §5/§6), and
  no health claims.
- **"Berlin's Only Real Kacchi Biryani"** (the owner's kept claim) appears
  once, in English, exactly as written. Never translate it. The toolkit
  flags it for a legal check before any paid use.
- **Owner rulings, 2026-12-03:** the founder's doctor story, "never frozen" and
  "45+ spices" are confirmed for public use. "halal" and "100%" stay off
  until a supplier or certifier is named.

## Not done yet

- Email templates (`worker/src/lib/subscriptionEmails.ts`, `email.ts`) to the
  toolkit's email spec: ivory body, charcoal header, Deep Ghee links.
- Tracked-link sources for TikTok, X, Pinterest, LinkedIn and Reddit: the
  warehouse repo has to seed those channels first (see `worker/src/lib/trackedLinks.ts`).
