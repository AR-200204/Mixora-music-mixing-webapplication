export interface NavLinkItem {
  label: string;
  href: string;
}

/** In-page anchors used by the landing navbar and footer. */
export const landingNavLinks: NavLinkItem[] = [
  { label: 'Features', href: '#features' },
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'About', href: '#about' },
];
