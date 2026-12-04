import { Component, type ErrorInfo, type ReactNode } from "react";
import { HashRouter } from "react-router-dom";
import { AppRoutes } from "@/app/router";
import { Toaster } from "@/components/common/Toaster";
import { Button } from "@/components/common/Button";
import { currentLanguage, translate } from "@/i18n";

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("InferHearth UI error", error, info);
  }

  render() {
    if (this.state.error) {
      const language = currentLanguage();
      return (
        <div className="app-shell flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
          <h1 className="text-xl font-semibold text-foreground">
            {translate(language, "appError.title")}
          </h1>
          <p className="max-w-lg break-words font-mono text-xs text-danger">
            {this.state.error.message}
          </p>
          <Button variant="primary" onClick={() => window.location.reload()}>
            {translate(language, "appError.reload")}
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <HashRouter>
        <AppRoutes />
        <Toaster />
      </HashRouter>
    </ErrorBoundary>
  );
}
