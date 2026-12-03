// Builds every raster logo asset from the brand toolkit's official vector
// files (dk-brandtoolkit, assets/logo/), which are committed unchanged in
// src/assets/brand/. Called from build-images.mjs, so `bun run images:build`
// regenerates them together with the photos; `bun run images:logo` runs just
// this part.
//
// The site itself uses the SVGs directly (header, footer, structured data).
// Only places that cannot take an SVG get a raster here:
//   - public/favicon.ico + public/favicons/*  (browser tabs, home screens)
//   - public/og-image.jpg                     (WhatsApp/Facebook link previews)
//   - public/email-logo.png                   (newsletter + order emails)
//
// Brand rules that apply (brand.md section 4): never redraw, recolour or add
// effects to the logo; the primary gold logo goes on Handi Charcoal #201D1E;
// whenever the logo appears without words, use the full handi icon. To update
// the logo, replace the SVGs with newer toolkit files and re-run - never edit
// the SVGs by hand.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const BRAND_DIR = path.resolve("src/assets/brand");
const LOGO_SVG = path.join(BRAND_DIR, "dk-logo-primary-gold.svg");
// The favicon variant: the full handi on a Handi Charcoal square, already
// padded by the toolkit for small sizes.
const FAVICON_SVG = path.join(BRAND_DIR, "dk-icon-favicon-charcoal.svg");
const PUBLIC_DIR = path.resolve("public");
const FAVICON_DIR = path.join(PUBLIC_DIR, "favicons");

// Handi Charcoal #201D1E - the brand ground (styles.css --charcoal).
const CHARCOAL = { r: 0x20, g: 0x1d, b: 0x1e };

// Render an SVG to a PNG buffer at a given pixel width. sharp rasterises at
// the SVG's own size times density/72, so ask for enough density to land at
// or above the target, then downscale - downscaling keeps edges crisp.
async function renderSvg(file, width) {
  const { width: svgWidth } = await sharp(file).metadata();
  const density = Math.max(72, Math.ceil((72 * width) / svgWidth));
  return sharp(file, { density }).resize({ width }).png().toBuffer();
}

function ico(pngs) {
  // ICO container holding PNG images (supported by every current browser).
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const entries = pngs.map(({ size, buf }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buf.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += buf.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]);
}

export async function buildLogo() {
  // 1. Email header logo: the full lockup, transparent PNG (email clients
  // handle PNG more reliably than SVG or WebP), 440 px wide for retina,
  // shown at 220. The email template puts it on a charcoal header.
  const email = await renderSvg(LOGO_SVG, 440);
  await sharp(email)
    .png({ compressionLevel: 9, palette: true, quality: 90 })
    .toFile(path.join(PUBLIC_DIR, "email-logo.png"));

  // 2. Favicons: the toolkit's charcoal favicon square at every size the
  // site's <head> and home-screen icons ask for.
  await mkdir(FAVICON_DIR, { recursive: true });
  const sizes = [16, 32, 48, 64, 128, 180, 192, 512];
  const pngs = {};
  for (const s of sizes) {
    pngs[s] = await sharp(await renderSvg(FAVICON_SVG, s))
      .png({ compressionLevel: 9 })
      .toBuffer();
    await writeFile(path.join(FAVICON_DIR, `icon-${s}.png`), pngs[s]);
  }
  await writeFile(path.join(FAVICON_DIR, "apple-touch-icon.png"), pngs[180]);
  for (const s of [16, 32, 48])
    await writeFile(path.join(FAVICON_DIR, `favicon-${s}.png`), pngs[s]);
  await writeFile(
    path.join(PUBLIC_DIR, "favicon.ico"),
    ico([16, 32, 48].map((s) => ({ size: s, buf: pngs[s] }))),
  );

  // 3. Social-share card (WhatsApp, Facebook, LinkedIn): 1200x630, the
  // primary logo centred on Handi Charcoal. 560 px wide leaves far more than
  // the required clear space (the height of the "D") on every side.
  const card = await renderSvg(LOGO_SVG, 560);
  await sharp({ create: { width: 1200, height: 630, channels: 3, background: CHARCOAL } })
    .composite([{ input: card, gravity: "center" }])
    .jpeg({ quality: 90, mozjpeg: true })
    .toFile(path.join(PUBLIC_DIR, "og-image.jpg"));
}

// `bun run images:logo` - run on its own without re-encoding every photo.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildLogo();
  console.log("wrote favicons, og-image.jpg and email-logo.png from src/assets/brand/");
}
