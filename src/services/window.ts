import { call } from "./api";

export const resolveClose = (
  action: "tray" | "quit" | "cancel",
  remember = false,
) => call<void>("resolve_close", { action, remember });
