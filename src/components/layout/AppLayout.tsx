import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { useBackendEvents } from "@/hooks/useBackendEvents";
import { useBootstrap } from "@/hooks/useBootstrap";
import { CloseRequestDialog } from "./CloseRequestDialog";

/**
 * macOS fullscreen hides the title bar and traffic lights, so the title bar strip the
 * shell reserves in windowed mode would become dead space. Collapse it while fullscreen.
 */
function useTitlebarFullscreen() {
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window) || !navigator.userAgent.includes("Macintosh")) {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        const sync = async () => {
          const fullscreen = await win.isFullscreen();
          if (disposed) return;
          document.documentElement.classList.toggle("titlebar-fullscreen", fullscreen);
        };
        await sync();
        unlisten = await win.onResized(() => void sync());
      } catch {
        // Window chrome is cosmetic; the windowed inset stays if the query fails.
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
      document.documentElement.classList.remove("titlebar-fullscreen");
    };
  }, []);
}

export function AppLayout() {
  useBootstrap();
  useBackendEvents();
  useTitlebarFullscreen();
  const location = useLocation();

  return (
    <div className="app-shell flex h-full min-h-0">
      <div className="titlebar-drag-region" data-tauri-drag-region aria-hidden="true" />
      <Sidebar />
      <main className="scrollbar min-h-0 flex-1 overflow-y-auto">
        <div
          key={location.pathname}
          className="mx-auto w-full max-w-[1500px] animate-page px-8 pb-7 pt-[calc(var(--content-top)_+_var(--titlebar-inset))]"
        >
          <Outlet />
        </div>
      </main>
      <CloseRequestDialog />
    </div>
  );
}
