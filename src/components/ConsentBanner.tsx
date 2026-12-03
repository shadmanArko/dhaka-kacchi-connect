import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocaleLink } from "@/components/layout/LocaleLink";
import { giveConsent, hasRespondedToConsent, withdrawConsent } from "@/lib/analytics";

/**
 * GDPR cookie-consent banner. Shown once, the first time a visitor with no
 * recorded choice loads the site - see analytics.ts for exactly what
 * "Accept" vs. "Reject" each actually do (both still give real, if
 * different, analytics value; neither is a dark pattern - same-weight
 * buttons, no pre-ticked box, Reject exactly as easy to find as Accept).
 */
export function ConsentBanner() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(!hasRespondedToConsent());
  }, []);

  // This used to claim role="dialog" while having no aria-modal, no focus
  // trap and no programmatic focus - so assistive tech announced a dialog
  // that behaved like ordinary page content. It genuinely IS ordinary page
  // content: consent isn't a precondition for ordering, the page behind stays
  // usable, and trapping focus here would be hostile. So it's a labelled
  // region now, which is what it actually is. Deliberately no autofocus
  // either - stealing focus on every first page load is its own regression.
  if (!visible) return null;

  function accept() {
    giveConsent();
    setVisible(false);
  }

  function reject() {
    withdrawConsent();
    setVisible(false);
  }

  return (
    <div
      role="region"
      aria-label={t("a11y.cookieConsent")}
      className="fixed inset-x-0 bottom-0 z-[45] border-t border-line bg-charcoal/97 backdrop-blur-sm px-6 py-6 md:px-10"
    >
      <div className="mx-auto flex max-w-[900px] flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="font-sans text-[0.82rem] leading-[1.7] text-smoke">
          {t("consent.text")}{" "}
          <LocaleLink
            to="/privacy"
            className="text-gold underline underline-offset-4 hover:text-steam-gold"
          >
            {t("consent.learnMore")}
          </LocaleLink>
          .
        </p>
        <div className="flex shrink-0 gap-3">
          <button
            type="button"
            onClick={reject}
            className="flex-1 border border-line px-6 py-3 font-sans text-[0.8125rem] uppercase tracking-[0.15em] font-medium text-cream transition-colors hover:border-gold/50 sm:flex-none"
          >
            {t("consent.reject")}
          </button>
          <button
            type="button"
            onClick={accept}
            className="flex-1 bg-gold px-6 py-3 font-sans text-[0.8125rem] uppercase tracking-[0.15em] font-medium text-charcoal transition-colors hover:bg-steam-gold sm:flex-none"
          >
            {t("consent.accept")}
          </button>
        </div>
      </div>
    </div>
  );
}
