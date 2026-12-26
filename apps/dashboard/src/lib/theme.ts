/**
 * A cookie, because the server can then send the page in the right theme and nothing flashes. Without a choice there
 * is no cookie, and the page follows the system.
 */
export type Theme = "system" | "light" | "dark";
export const THEME_COOKIE = "theme";
const YEAR_SECONDS = 31_536_000;

export const readTheme = (value: string | undefined): Theme => (value === "light" || value === "dark" ? value : "system");

export const currentTheme = (): Theme => readTheme(document.documentElement.dataset.theme);

export function chooseTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  const value = theme === "system" ? "; max-age=0" : `${theme}; max-age=${YEAR_SECONDS}`;
  document.cookie = `${THEME_COOKIE}=${value}; path=/; samesite=lax`;
}
