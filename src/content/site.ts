/**
 * Site-wide content and configuration.
 * One-file edit changes the WhatsApp number, email, socials, or nav.
 */

export const site = {
  name: "Dhaka Kacchi Berlin",
  tagline: "A piece of Old Dhaka in Berlin.", // the official tagline, word for word
  location: "Berlin, Germany",
  email: "hello@dhakakacchi.com",
  // Apex, not www - www 301s here (see public/.htaccess), so printing the
  // www form in the footer would advertise the non-canonical hostname.
  website: "dhakakacchi.com",
  whatsappNumber: "4915563583687", // country code + number, no +
} as const;

/**
 * Our profiles, in the order the site shows them (Instagram first - the
 * brand's lead channel - then video, then the rest). One edit here updates
 * the home page's social section, the footer and the structured data's
 * `sameAs` list. Handles are shown as each platform spells them: X and TikTok
 * use dhaka_kacchi, everywhere else dhakakacchi.
 */
export const socialProfiles = [
  {
    platform: "instagram",
    label: "Instagram",
    handle: "@dhakakacchi",
    url: "https://www.instagram.com/dhakakacchi",
  },
  {
    platform: "tiktok",
    label: "TikTok",
    handle: "@dhaka_kacchi",
    url: "https://www.tiktok.com/@dhaka_kacchi",
  },
  {
    platform: "youtube",
    label: "YouTube",
    handle: "@DhakaKacchi",
    url: "https://www.youtube.com/@DhakaKacchi/shorts",
  },
  {
    platform: "facebook",
    label: "Facebook",
    handle: "DhakaKacchi",
    url: "https://www.facebook.com/DhakaKacchi/",
  },
  {
    platform: "threads",
    label: "Threads",
    handle: "@dhakakacchi",
    url: "https://www.threads.com/@dhakakacchi",
  },
  { platform: "x", label: "X", handle: "@Dhaka_Kacchi", url: "https://x.com/Dhaka_Kacchi" },
  {
    platform: "pinterest",
    label: "Pinterest",
    handle: "dhakakacchi",
    url: "https://www.pinterest.com/dhakakacchi/",
  },
  {
    platform: "linkedin",
    label: "LinkedIn",
    handle: "Dhaka Kacchi",
    url: "https://www.linkedin.com/company/dhakakacchi/",
  },
  {
    platform: "reddit",
    label: "Reddit",
    handle: "u/dhakakacchi",
    url: "https://www.reddit.com/user/dhakakacchi/",
  },
] as const;

export type SocialPlatform = (typeof socialProfiles)[number]["platform"];

// `labelKey` is looked up via t() at render time (see SiteHeader) - kept as
// a key here, not the English label, so this file doesn't need touching
// when a translation changes.
export const nav = [
  { labelKey: "nav.home", to: "/" as const },
  { labelKey: "nav.about", to: "/about" as const },
  { labelKey: "nav.history", to: "/history" as const },
  { labelKey: "nav.subscribe", to: "/subscribe" as const },
] as const;

export const orderCTA = { labelKey: "nav.orderNow", to: "/order" as const };
