import { BrandIcon, type BrandIconName } from "@/components/ui/BrandIcon";
import { useTranslation } from "react-i18next";

export function BerlinBanner() {
  const { t } = useTranslation();
  const items: { icon: BrandIconName; label: string }[] = [
    { icon: "pin", label: t("banner.berlin") },
    { icon: "calendar-saturday", label: t("banner.cooked") },
    { icon: "clock", label: t("banner.deadline") },
    { icon: "delivery", label: t("banner.pickup") },
  ];
  return (
    <div className="border-y border-line bg-dum-black py-7 px-6 md:px-14">
      <div className="flex flex-wrap items-center justify-center gap-x-10 gap-y-3">
        {items.map(({ icon, label }, i) => (
          <div key={label} className="flex items-center gap-2.5">
            <BrandIcon name={icon} size={16} className="text-gold" />
            <span className="font-sans text-xs uppercase tracking-[0.2em] font-medium text-smoke">
              {label}
            </span>
            {i < items.length - 1 && <span className="hidden md:inline text-line ml-6">·</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
