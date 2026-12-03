import { type ReactNode } from "react";
import { Reveal } from "@/components/ui/Reveal";
import { Eyebrow } from "@/components/ui/Typography";
import { LocaleButtonLink } from "@/components/layout/LocaleLink";

type Props = {
  eyebrow: string;
  title: ReactNode;
  body: string;
  ctaLabel: string;
  ctaTo: "/subscribe" | "/order" | "/about";
  footnote?: string;
};

export function CTASection({ eyebrow, title, body, ctaLabel, ctaTo, footnote }: Props) {
  return (
    <section className="border-t border-line bg-charcoal py-24 md:py-32 px-6 md:px-14 text-center">
      <Reveal className="max-w-[720px] mx-auto">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h2 className="font-serif font-semibold text-cream leading-[1.1] text-[clamp(2.5rem,5.5vw,4.2rem)] mb-4 [&_em]:not-italic [&_em]:italic [&_em]:font-normal [&_em]:text-gold">
          {title}
        </h2>
        <p className="font-sans text-[0.95rem] leading-[1.85] text-smoke mb-12">{body}</p>
        <LocaleButtonLink to={ctaTo} variant="gold">
          <span>{ctaLabel}</span>
          <span aria-hidden>→</span>
        </LocaleButtonLink>
        {footnote && (
          <p className="mt-9 font-sans text-xs uppercase tracking-[0.2em] font-medium text-smoke">
            {footnote}
          </p>
        )}
      </Reveal>
    </section>
  );
}
