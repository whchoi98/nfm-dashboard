// Whether the menu on the left is folded to its icons. In a cookie, so that the server already draws
// the page with the right width (root layout) and nothing moves after the load.
export const MENU_COOKIE = 'nfm-menu';

export const isFolded = (cookie: string | undefined): boolean => cookie === 'icons';

export const menuCookie = (folded: boolean): string =>
  `${MENU_COOKIE}=${folded ? 'icons' : 'open'}; Max-Age=31536000; Path=/; SameSite=Lax`;
