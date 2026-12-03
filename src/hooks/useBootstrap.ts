import { useEffect } from "react";
import { useAppStore } from "@/app/store/useAppStore";

export function useBootstrap() {
  const bootstrap = useAppStore((state) => state.bootstrap);
  const bootstrapped = useAppStore((state) => state.bootstrapped);
  useEffect(() => {
    if (!bootstrapped) void bootstrap();
  }, [bootstrap, bootstrapped]);
}
