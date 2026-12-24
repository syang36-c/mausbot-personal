import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { CardDeck } from "./components/cards/CardDeck";
import { UniversalFilePreviewHost } from "./components/herdr/UniversalFilePreview";
import { PageBoundary } from "./components/PageBoundary";
import { bootstrapBrand } from "./lib/brand";
import { loadPageLanguage } from "./lib/language-preference";
import { openLiveEvents, publishLiveFrame, publishMissedFrames } from "./lib/live-events";
import { settleInterfaceMode } from "./lib/new-look";
import { readSkin, wearSkin } from "./lib/skins";
import type { ServerFrame } from "../shared/wire";
import "./styles.css";

// The pending cards in a window of their own (electron/card-window.mjs). Only its own preload gives a page the bridge;
// anywhere else this address is the app.
const bridge = window.cardWindow;

function CardWindow() {
  useEffect(() => {
    const look = () => wearSkin(readSkin());
    const dark = matchMedia("(prefers-color-scheme: dark)");
    window.addEventListener("storage", look);
    dark.addEventListener("change", look);
    const stop = openLiveEvents({ onFrame: (frame) => publishLiveFrame(frame as ServerFrame), onSnapshotRequired: async () => { publishMissedFrames(); return true; } });
    return () => { window.removeEventListener("storage", look); dark.removeEventListener("change", look); stop(); };
  }, []);
  return <><CardDeck window={bridge} /><UniversalFilePreviewHost /></>;
}

if (bridge) {
  settleInterfaceMode();
  wearSkin(readSkin());
  document.documentElement.style.background = document.body.style.background = "transparent";
  void Promise.all([bootstrapBrand(), loadPageLanguage()]).then(() => {
    createRoot(document.getElementById("root")!).render(<StrictMode><PageBoundary><CardWindow /></PageBoundary></StrictMode>);
  });
} else {
  location.replace(`/${location.search}${location.hash}`);
}
