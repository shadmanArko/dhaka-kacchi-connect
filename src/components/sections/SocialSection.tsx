import { useTranslation } from "react-i18next";
import { Reveal } from "@/components/ui/Reveal";
import { Eyebrow } from "@/components/ui/Typography";
import { SocialIcon } from "@/components/ui/SocialIcon";
import { socialProfiles } from "@/content/site";
import { trackWarehouseEvent } from "@/lib/analytics";

/**
 * Every profile as a tile: gold mark, platform name, handle. Brand rules
 * (dk-brandtoolkit): square corners, ember surface, gold hairlines, gold used
 * "like jewellery" - so no platform colours or gradients on hover, just the
 * hairline turning gold. Nine tiles make a 3x3 grid from sm up; on a phone
 * three narrow columns still fit (the handle is hidden below sm, where it
 * would wrap).
 */
export function SocialSection() {
  const { t } = useTranslation();
  return (
    <section className="border-t border-line bg-dum-black py-20 px-6 md:px-14 text-center">
      <Reveal className="max-w-[900px] mx-auto">
        <Eyebrow>{t("social.eyebrow")}</Eyebrow>
        <h2 className="font-serif font-semibold text-cream text-[clamp(2rem,4vw,3rem)] leading-[1.15] mb-3.5 [&_em]:not-italic [&_em]:italic [&_em]:font-normal [&_em]:text-gold">
          {t("social.titlePre")} <em>{t("social.titleEm")}</em>
        </h2>
        <p className="font-sans text-[0.94rem] leading-[1.85] text-smoke mb-12">
          {t("social.bodyLine1")}
          <br />
          {t("social.bodyLine2")}
        </p>

        <ul className="grid grid-cols-3 gap-2 sm:gap-3 max-w-[720px] mx-auto">
          {socialProfiles.map((p) => (
            <li key={p.platform}>
              <a
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("social.profileLink", { platform: p.label })}
                onClick={() =>
                  trackWarehouseEvent("social_click", {
                    platform: p.platform,
                    placement: "home_section",
                  })
                }
                className="group flex h-full flex-col items-center gap-2 border border-line bg-ember px-2 py-5 sm:px-4 sm:py-6 transition-colors hover:border-gold"
              >
                <SocialIcon
                  platform={p.platform}
                  size={24}
                  className="text-gold transition-colors group-hover:text-steam-gold"
                />
                <span className="font-sans text-sm font-medium text-cream">{p.label}</span>
                <span className="hidden sm:block font-sans text-xs text-smoke">{p.handle}</span>
              </a>
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  );
}
