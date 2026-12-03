import { useTranslation } from "react-i18next";
import { site } from "@/content/site";
import { LocaleLink } from "@/components/layout/LocaleLink";
import { SocialLinks } from "@/components/layout/SocialLinks";
import { buildWaLink } from "@/lib/whatsapp";
import { trackWarehouseEvent } from "@/lib/analytics";
import logo from "@/assets/brand/dk-logo-primary-gold.svg";

export function SiteFooter() {
  const { t } = useTranslation();
  return (
    <footer
      data-menu-inert
      className="grid grid-cols-1 md:grid-cols-3 items-center gap-6 border-t border-line bg-dum-black px-6 md:px-14 py-14 text-center md:text-left"
    >
      <div className="flex justify-center md:justify-start">
        <LocaleLink to="/" aria-label={t("a11y.homeLink", { name: site.name })}>
          {/* Primary gold logo on Dum Black is an approved pairing. No
              opacity/hover effect: the toolkit forbids altering its colours. */}
          <img src={logo} alt={site.name} width={800} height={491} className="h-auto w-[136px]" />
        </LocaleLink>
      </div>

      <div className="font-sans text-[0.76rem] leading-[1.8] text-smoke text-center">
        {t("footer.tagline")}
        <br />
        <span className="text-smoke">
          © {new Date().getFullYear()} {site.name} · {t("footer.rights")}
        </span>
      </div>

      <div className="font-sans text-[0.76rem] leading-[1.8] text-smoke md:text-right text-center">
        <a
          href={`mailto:${site.email}`}
          onClick={() => trackWarehouseEvent("contact", { channel: "email" })}
          className="text-gold no-underline hover:underline"
        >
          {site.email}
        </a>
        <br />
        {/* The only contact channel reachable from every page - before this the
            footer offered a mobile customer nothing but an email address. */}
        <a
          href={buildWaLink()}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackWarehouseEvent("contact", { channel: "whatsapp" })}
          className="text-gold no-underline hover:underline"
        >
          {t("footer.whatsapp")}
        </a>
        <br />
        <span>
          {site.website} · {t("footer.berlin")}
        </span>
        <br />
        <LocaleLink to="/privacy" className="text-smoke no-underline hover:underline">
          {t("footer.privacy")}
        </LocaleLink>
        <span aria-hidden="true"> · </span>
        <LocaleLink to="/terms" className="text-smoke no-underline hover:underline">
          {t("footer.terms")}
        </LocaleLink>
      </div>

      {/* Every profile, on every page, under a quiet gold hairline. */}
      <SocialLinks placement="footer" className="md:col-span-3 border-t border-line pt-6" />
    </footer>
  );
}
