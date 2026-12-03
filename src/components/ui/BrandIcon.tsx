import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The brand toolkit's line icons (dk-brandtoolkit assets/icons/, v1.0) -
 * copied 1:1, never redrawn here. Use these instead of emoji anywhere on the
 * site (the toolkit allows emoji in social captions only).
 *
 * Toolkit spec: 24x24, 1.5px stroke, round caps and joins, no fill, colour =
 * currentColor - so an icon takes the text colour around it (gold on
 * charcoal is the default pairing). Smallest size: 16px.
 *
 * To add or update an icon, take the new file from the toolkit and copy its
 * inner elements below unchanged. New icons must come from the toolkit.
 */
const ICONS = {
  box: (
    <>
      <path d="M2.75 7.5H21.25V10.5H2.75Z" />
      <path d="M4 10.5L5.25 19.5H18.75L20 10.5" />
      <path d="M9.5 13.5H14.5V16.5H9.5Z" />
    </>
  ),
  "calendar-saturday": (
    <>
      <path d="M3 5H21V21H3Z" />
      <path d="M3 9.5H21" />
      <path d="M8 3V7" />
      <path d="M16 3V7" />
      <circle cx="7" cy="13.5" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="13.5" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="7" cy="17" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="17" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="16" cy="15.25" r="2.75" />
    </>
  ),
  camera: (
    <>
      <path d="M3 8H7.5L9 5.5H15L16.5 8H21V19.5H3Z" />
      <circle cx="12" cy="13.5" r="3.5" />
      <circle cx="17.75" cy="10.75" r="0.75" fill="currentColor" stroke="none" />
    </>
  ),
  chat: (
    <>
      <path d="M12 3.5C16.7 3.5 20.5 7 20.5 11.5C20.5 16 16.7 19.5 12 19.5C10.8 19.5 9.6 19.3 8.6 18.9L4 20.5L5.3 16.4C4.2 15 3.5 13.3 3.5 11.5C3.5 7 7.3 3.5 12 3.5Z" />
      <circle cx="8.5" cy="11.5" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="12" cy="11.5" r="0.75" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="11.5" r="0.75" fill="currentColor" stroke="none" />
    </>
  ),
  "chef-hat": (
    <>
      <path d="M7 14C4.8 13.5 3.6 11.6 4.1 9.7C4.6 7.8 6.6 6.7 8.6 7.2C9.1 5 10.5 3.5 12 3.5C13.5 3.5 14.9 5 15.4 7.2C17.4 6.7 19.4 7.8 19.9 9.7C20.4 11.6 19.2 13.5 17 14" />
      <path d="M7 14V20.5H17V14" />
      <path d="M7 17.25H17" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6.75V12L15.5 14" />
    </>
  ),
  delivery: (
    <>
      <circle cx="6" cy="17.5" r="2.5" />
      <circle cx="18" cy="17.5" r="2.5" />
      <path d="M3 6H9.5V11H3Z" />
      <path d="M3 13.5H11L13 17.5H14.75C15.2 15.6 16 14 17 12.8" />
      <path d="M18 17.5L15.75 6.5" />
      <path d="M14.25 6.5H17.25" />
    </>
  ),
  flame: (
    <>
      <path d="M12 21C8.4 21 6 18.4 6 15.2C6 11.2 9.6 9.4 10.4 3C13.6 5.6 18 9.6 18 15.2C18 18.4 15.6 21 12 21Z" />
      <path d="M12 21C10.3 21 9.25 19.8 9.25 18.3C9.25 16.3 11 15.4 11.6 12.75C13.1 14 14.75 15.9 14.75 18.3C14.75 19.8 13.7 21 12 21Z" />
    </>
  ),
  glass: (
    <>
      <path d="M14.6 6.5H16.5L15.2 21H5.8L4.5 6.5H9.4" />
      <path d="M4.95 10.5H15.95" />
      <path d="M11.5 10.5C11.5 6.6 14.6 3.5 20 3C20 7.5 16.5 10.3 11.5 10.5Z" />
      <path d="M11.5 10.5L16 6.5" />
    </>
  ),
  "hand-heart": (
    <>
      <path d="M12.5 12C12.5 12 8 9.4 8 6.6C8 5.1 9.1 4 10.5 4C11.4 4 12.1 4.5 12.5 5.2C12.9 4.5 13.6 4 14.5 4C15.9 4 17 5.1 17 6.6C17 9.4 12.5 12 12.5 12Z" />
      <path d="M3 14V21" />
      <path d="M3 15H6.5C7.6 15 8.6 15.4 9.4 16H12.4C13.2 16 13.8 16.6 13.8 17.35C13.8 18.1 13.2 18.7 12.4 18.7H9" />
      <path d="M3 20.5H13.25L19.9 17.1C20.7 16.7 21 15.8 20.6 15.1C20.2 14.5 19.4 14.3 18.8 14.6L13.7 17.2" />
    </>
  ),
  handi: (
    <>
      <path d="M12 6V4" />
      <path d="M8.25 9C8.25 7.2 9.9 6 12 6C14.1 6 15.75 7.2 15.75 9" />
      <path d="M5.5 9H18.5" />
      <path d="M7.25 9C7.75 9.6 8 10.2 7.75 10.9C7.2 12 3.75 12.9 3.75 16C3.75 19.3 7.4 21 12 21C16.6 21 20.25 19.3 20.25 16C20.25 12.9 16.8 12 16.25 10.9C16 10.2 16.25 9.6 16.75 9" />
      <path d="M4.4 14.25C9.3 15.35 14.7 15.35 19.6 14.25" />
    </>
  ),
  leaf: (
    <>
      <path d="M5 19C5 10.7 10.2 5 19.5 4.5C19.5 13.8 13.8 19 5 19Z" />
      <path d="M3.5 20.5L15.5 8.5" />
    </>
  ),
  mail: (
    <>
      <path d="M3 5.5H21V18.5H3Z" />
      <path d="M3.5 6L12 12.5L20.5 6" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21C12 21 5.5 15.2 5.5 9.5C5.5 5.9 8.4 3 12 3C15.6 3 18.5 5.9 18.5 9.5C18.5 15.2 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.25" />
    </>
  ),
  seal: (
    <>
      <path d="M12 3.9Q14.76 1.69 16.05 4.99Q19.55 4.45 19.01 7.95Q22.31 9.24 20.1 12Q22.31 14.76 19.01 16.05Q19.55 19.55 16.05 19.01Q14.76 22.31 12 20.1Q9.24 22.31 7.95 19.01Q4.45 19.55 4.99 16.05Q1.69 14.76 3.9 12Q1.69 9.24 4.99 7.95Q4.45 4.45 7.95 4.99Q9.24 1.69 12 3.9Z" />
      <circle cx="12" cy="12" r="4.25" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  spice: (
    <>
      <path d="M12 9.4C9.84 7.2 10.18 5.3 12 2.9C13.82 5.3 14.16 7.2 12 9.4ZM13.84 10.16C13.87 7.08 15.45 5.97 18.43 5.57C18.03 8.55 16.92 10.13 13.84 10.16ZM14.6 12C16.8 9.84 18.7 10.18 21.1 12C18.7 13.82 16.8 14.16 14.6 12ZM13.84 13.84C16.92 13.87 18.03 15.45 18.43 18.43C15.45 18.03 13.87 16.92 13.84 13.84ZM12 14.6C14.16 16.8 13.82 18.7 12 21.1C10.18 18.7 9.84 16.8 12 14.6ZM10.16 13.84C10.13 16.92 8.55 18.03 5.57 18.43C5.97 15.45 7.08 13.87 10.16 13.84ZM9.4 12C7.2 14.16 5.3 13.82 2.9 12C5.3 10.18 7.2 9.84 9.4 12ZM10.16 10.16C7.08 10.13 5.97 8.55 5.57 5.57C8.55 5.97 10.13 7.08 10.16 10.16Z" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  steam: (
    <>
      <path d="M12 20.5C9.8 18.3 9.8 16.2 12 14C14.2 11.8 14.2 9.7 12 7.5C10.9 6.4 10.9 4.6 12 3.5" />
      <path d="M6.5 20.5C4.8 18.8 4.8 17.2 6.5 15.5C8.2 13.8 8.2 12.2 6.5 10.5" />
      <path d="M17.5 20.5C15.8 18.8 15.8 17.2 17.5 15.5C19.2 13.8 19.2 12.2 17.5 10.5C16.65 9.65 16.65 8.35 17.5 7.5" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type BrandIconName = keyof typeof ICONS;

export function BrandIcon({
  name,
  size = 24,
  className,
}: {
  name: BrandIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0", className)}
    >
      {ICONS[name]}
    </svg>
  );
}
