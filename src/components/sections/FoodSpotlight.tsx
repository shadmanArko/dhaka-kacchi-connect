import { useTranslation } from "react-i18next";
import { Reveal } from "@/components/ui/Reveal";
import { getSpecs } from "@/content/timeline";
import { Photo } from "@/components/ui/Photo";

export function FoodSpotlight() {
  const { t } = useTranslation();
  const specs = getSpecs(t);
  return (
    <section className="border-t border-line bg-dum-black">
      <div className="relative h-[70vh] min-h-[480px] overflow-hidden flex items-center justify-center">
        <Photo
          name="kacchi"
          sizes="100vw"
          alt={t("alt.spotlight")}
          className="absolute inset-0 w-full h-full object-cover object-[center_40%] animate-img-zoom"
        />
        {/* Flat Dum Black scrim so text over the photo keeps its contrast -
            the toolkit asks for a flat scrim, not a decorative gradient. */}
        <div aria-hidden className="absolute inset-0 z-[1] bg-dum-black/70" />
        <Reveal className="relative z-[2] w-full text-center px-8">
          <span className="block mb-5 font-sans text-xs uppercase tracking-[0.2em] font-medium text-gold">
            {t("spotlight.eyebrow")}
          </span>
          <h2 className="font-serif font-semibold text-cream leading-none text-[clamp(2.5rem,7vw,5.5rem)] mb-5">
            {t("spotlight.titleLine1")}{" "}
            <em className="not-italic italic font-normal text-gold">{t("spotlight.titleEm")}</em>
            <br />
            {t("spotlight.titleLine2")}
          </h2>
          <p className="max-w-[580px] mx-auto font-sans text-[0.97rem] leading-[1.95] text-cream">
            {t("spotlight.body")}
          </p>
        </Reveal>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 border-t border-line">
        {specs.map((s, i) => (
          <div
            key={s.label}
            className={`px-6 md:px-8 py-12 text-center ${
              i < specs.length - 1 ? "md:border-r border-line" : ""
            } ${i % 2 === 0 ? "border-r md:border-r" : ""} ${
              i < specs.length - 2 ? "border-b md:border-b-0 border-line" : ""
            }`}
          >
            <span className="block font-serif font-semibold text-[3.2rem] text-gold mb-2 leading-none">
              {s.value}
            </span>
            <span className="font-sans text-xs uppercase tracking-[0.2em] font-medium text-smoke">
              {s.label}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
