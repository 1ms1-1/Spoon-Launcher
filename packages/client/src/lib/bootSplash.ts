/** The launch screen in index.html: closed once the app has its data, or turned into an error notice. */
const shownAt = typeof performance !== "undefined" ? performance.now() : 0;

function splash(): HTMLElement | null {
  return document.getElementById("boot-splash");
}

function stopTimer() {
  const w = window as unknown as { __spoonSplashTimer?: number };
  if (w.__spoonSplashTimer) clearInterval(w.__spoonSplashTimer);
  w.__spoonSplashTimer = undefined;
}

export function hideBootSplash() {
  const el = splash();
  if (!el || el.classList.contains("bs-hide")) return;
  // A very short flash reads as a flicker, so it stays up for at least half a second.
  const wait = Math.max(0, 500 - (performance.now() - shownAt));
  window.setTimeout(() => {
    stopTimer();
    el.classList.add("bs-hide");
    window.setTimeout(() => el.remove(), 400);
  }, wait);
}

export function showBootError(detail?: string) {
  const el = splash();
  if (!el) return;
  stopTimer();
  el.classList.add("bs-failed");
  const text = document.getElementById("bs-error-text");
  if (text && detail) text.textContent = detail;
}

/** Remembers the theme so the next launch screen opens in the same colours. */
export function rememberBootTheme(theme: string, accent: string) {
  try {
    localStorage.setItem("spoon.bootTheme", JSON.stringify({ theme, accent }));
  } catch {
    // private mode
  }
}
