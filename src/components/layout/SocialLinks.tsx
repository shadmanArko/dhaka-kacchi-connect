import { useTranslation } from "react-i18next";
import { socialProfiles } from "@/content/site";
import { SocialIcon } from "@/components/ui/SocialIcon";
import { trackWarehouseEvent } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/**
 * A compact row of every social profile - gold marks, no platform colours
 * (brand rule). Each link is a 44x44 tap target (WCAG 2.5.5) around a 20px
 * mark, and is named for screen readers, since the mark alone says nothing.
 *
 * `placement` is sent with the social_click event so the warehouse can tell
 * which spot on the site a click came from.
 */
export function SocialLinks({ placement, className }: { placement: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <ul
      aria-label={t("a11y.socialNav")}
      className={cn("flex flex-wrap items-center justify-center gap-1", className)}
    >
      {socialProfiles.map((p) => (
        <li key={p.platform}>
          <a
            href={p.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("social.profileLink", { platform: p.label })}
            title={p.label}
            onClick={() => trackWarehouseEvent("social_click", { platform: p.platform, placement })}
            className="flex h-11 w-11 items-center justify-center text-gold transition-colors hover:text-steam-gold"
          >
            <SocialIcon platform={p.platform} />
          </a>
        </li>
      ))}
    </ul>
  );
}
