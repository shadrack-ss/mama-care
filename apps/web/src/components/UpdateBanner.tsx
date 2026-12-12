import { useEffect, useState } from "react";

/**
 * The app saves itself for offline use. A new version now takes over as soon as it is downloaded
 * (workbox skipWaiting + clientsClaim in vite.config.ts), and this looks for one on every load and
 * every few minutes. On the sign-in screen nothing can be lost, so the page reloads at once;
 * anywhere else a banner waits for a tap, so a form being filled in is never wiped (SDD 9.2).
 */
export function UpdateBanner() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let timer: number | undefined;
    // A first install also fires controllerchange; only an upgrade (a controller existed before) counts.
    const hadController = !!navigator.serviceWorker.controller;
    let seen = false;

    const onControllerChange = () => {
      if (!hadController || seen) return;
      seen = true;
      const working = !!document.querySelector(".bottom-nav, .admin, .fam-app");
      if (working) setReady(true);
      else window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (!reg) return;
      void reg.update().catch(() => undefined);
      timer = window.setInterval(() => void reg.update().catch(() => undefined), 5 * 60 * 1000);
    });
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      if (timer) window.clearInterval(timer);
    };
  }, []);

  if (!ready) return null;
  return (
    <div role="status" className="update-banner">
      <span>A new version of Mama Care is ready.</span>
      <button type="button" onClick={() => window.location.reload()}>Update now</button>
    </div>
  );
}
