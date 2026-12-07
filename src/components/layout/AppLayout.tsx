import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { useBackendEvents } from "@/hooks/useBackendEvents";
import { useBootstrap } from "@/hooks/useBootstrap";
import { CloseRequestDialog } from "./CloseRequestDialog";

export function AppLayout() {
  useBootstrap();
  useBackendEvents();
  const location = useLocation();

  return (
    <div className="app-shell flex h-full min-h-0">
      <Sidebar />
      <main className="scrollbar min-h-0 flex-1 overflow-y-auto">
        <div
          key={location.pathname}
          className="mx-auto w-full max-w-[1500px] animate-page px-8 py-7"
        >
          <Outlet />
        </div>
      </main>
      <CloseRequestDialog />
    </div>
  );
}
