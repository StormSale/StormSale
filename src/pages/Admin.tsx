import React from "react";
import { AdminDashboard } from "../features/admin";

interface AdminProps {
  onBack?: () => void;
}

/** Route entry for the platform admin dashboard (see src/features/admin). */
export const Admin: React.FC<AdminProps> = ({ onBack }) => <AdminDashboard onBack={onBack} />;
