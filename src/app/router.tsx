import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import OverviewPage from "@/pages/Overview";
import ModelsPage from "@/pages/Models";
import DeploymentsPage from "@/pages/Deployments";
import DeploymentDetailPage from "@/pages/Deployments/DeploymentDetail";
import SettingsPage from "@/pages/Settings";
import AboutPage from "@/pages/About";

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/models" element={<ModelsPage />} />
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route path="/deployments/:id" element={<DeploymentDetailPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
