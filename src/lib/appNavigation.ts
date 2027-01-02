/**
 * App-wide page navigation for components that are not handed an
 * `onNavigate` prop (sidebars, deep form fields). App.tsx listens for the
 * event and switches page; unknown pages are ignored there.
 */
export const NAVIGATE_EVENT = "stormsale:navigate";

export function navigateTo(page: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<string>(NAVIGATE_EVENT, { detail: page }));
}
