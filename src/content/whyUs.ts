import type { TFunction } from "i18next";
import type { BrandIconName } from "@/components/ui/BrandIcon";

// Icons are the brand toolkit's line icons, never emoji (see BrandIcon).
export type WhyCard = { number: string; icon: BrandIconName; title: string; body: string };

export function getWhyUs(t: TFunction): WhyCard[] {
  return [
    { number: "01", icon: "seal", title: t("whyUs.card1.title"), body: t("whyUs.card1.body") },
    { number: "02", icon: "pin", title: t("whyUs.card2.title"), body: t("whyUs.card2.body") },
    { number: "03", icon: "spice", title: t("whyUs.card3.title"), body: t("whyUs.card3.body") },
    { number: "04", icon: "handi", title: t("whyUs.card4.title"), body: t("whyUs.card4.body") },
    {
      number: "05",
      icon: "hand-heart",
      title: t("whyUs.card5.title"),
      body: t("whyUs.card5.body"),
    },
    { number: "06", icon: "steam", title: t("whyUs.card6.title"), body: t("whyUs.card6.body") },
  ];
}

export function getValues(t: TFunction): WhyCard[] {
  return [
    { number: "01", icon: "flame", title: t("values.card1.title"), body: t("values.card1.body") },
    { number: "02", icon: "seal", title: t("values.card2.title"), body: t("values.card2.body") },
    { number: "03", icon: "leaf", title: t("values.card3.title"), body: t("values.card3.body") },
  ];
}
