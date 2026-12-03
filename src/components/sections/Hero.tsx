import { useTranslation } from "react-i18next";
import { LocaleButtonLink } from "@/components/layout/LocaleLink";
import { BrandIcon } from "@/components/ui/BrandIcon";
import { Tag } from "@/components/ui/Typography";
import { Photo } from "@/components/ui/Photo";

export function Hero() {
  const { t } = useTranslation();
  return (
    <section className="relative flex min-h-screen flex-col lg:flex-row overflow-hidden">
      {/* Left: copy */}
      <div className="relative z-10 flex-1 flex flex-col justify-center px-8 md:px-16 pt-36 pb-20 bg-charcoal">
        <span className="animate-fade-up opacity-0 [animation-delay:.3s] flex items-center gap-2 font-sans text-xs uppercase tracking-[0.2em] font-medium text-gold mb-7">
          <BrandIcon name="pin" size={16} /> {t("hero.locationBadge")}
        </span>

        <h1 className="animate-fade-up opacity-0 [animation-delay:.5s] font-serif font-semibold text-cream leading-[1.02] text-[clamp(3rem,6vw,5.25rem)] mb-3">
          {t("hero.titleLine1")}
          <br />
          <em className="not-italic italic font-normal text-gold font-serif">
            {t("hero.titleEm")}
          </em>
        </h1>

        <div className="animate-fade-up opacity-0 [animation-delay:.7s] my-7 h-px w-[50px] bg-gold" />

        <p className="animate-fade-up opacity-0 [animation-delay:.9s] max-w-md mb-4 text-[0.96rem] leading-[1.95] text-smoke">
          {t("hero.paragraph")}
        </p>

        {/* The brand promise, as in the toolkit's website-hero template:
            Cormorant 400 italic in gold. English in every locale - there is no
            approved German version (brand.md 3.10). */}
        <p
          lang="en"
          className="animate-fade-up opacity-0 [animation-delay:1s] mb-8 font-serif italic text-gold text-[1.35rem] leading-snug"
        >
          {t("hero.promise")}
        </p>

        {/* The weekly rhythm, above the fold. BerlinBanner says the same thing
            but sits below a min-h-screen hero, so it can't carry this alone.
            Deliberately ONE pill, not two: at 375px two pills wrap to a second
            line (74px vs 32px) and push the Order Now / Our Story buttons off
            the bottom of a 812px-tall phone screen. Measured at 375x812 with
            the promise line: CTAs end at 729px (EN) and 745px (DE). Keep the
            paragraph to one line of body (brand.md section 8) - a three-line
            version pushed the German CTA to 865px, off screen. */}
        <div className="animate-fade-up opacity-0 [animation-delay:1.1s] mb-8 flex flex-wrap gap-2.5">
          <Tag>{t("hero.weeklyTag")}</Tag>
        </div>

        <div className="animate-fade-up opacity-0 [animation-delay:1.3s] flex flex-wrap gap-4">
          <LocaleButtonLink to="/order" variant="gold">
            <span>{t("hero.orderNow")}</span>
            <span aria-hidden>→</span>
          </LocaleButtonLink>
          <LocaleButtonLink to="/about" variant="ghost">
            <span>{t("hero.ourStory")}</span>
          </LocaleButtonLink>
        </div>
      </div>

      {/* Right: photo */}
      <div className="relative w-full lg:w-[48%] h-[55vw] min-h-[300px] lg:h-auto lg:min-h-full overflow-hidden shrink-0">
        {/* This is the LCP element, so it's worth being precise. The
            variants (480/800/1313 wide, AVIF + WebP - see lib/photos.ts) are
            the SAME files the product card and the spotlight use for this
            photo, so on a phone (all three slots ~100vw) it is downloaded
            once. An 800w candidate covers a 2x phone (390 CSS px -> 780px
            needed); 3x phones take the 1313w. width/height give the
            intrinsic ratio so the box is reserved and the hero doesn't shift
            as it loads. loading=eager + fetchpriority=high mark it as the one
            image worth fetching first; a <link rel=preload> would add
            nothing, because the prerendered HTML already contains this <img>
            and the browser's preload scanner finds it immediately. */}
        <Photo
          name="kacchi"
          sizes="(min-width: 1024px) 48vw, 100vw"
          alt={t("alt.hero")}
          className="absolute inset-0 w-full h-full object-cover object-[center_30%] animate-img-zoom"
          loading="eager"
          fetchPriority="high"
        />
      </div>
    </section>
  );
}
