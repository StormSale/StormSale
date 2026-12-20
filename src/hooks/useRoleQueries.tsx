import { useQuery } from "@tanstack/react-query";

async function fetchRoleSnapshot(role: string) {
  return { role, refreshedAt: Date.now() };
}

export function useAffiliateRoleQuery(enabled = true) {
  return useQuery({
    queryKey: ["role", "affiliate"],
    queryFn: () => fetchRoleSnapshot("AFFILIATE"),
    enabled,
  });
}

export function useAdvertiserRoleQuery(enabled = true) {
  return useQuery({
    queryKey: ["role", "advertiser"],
    queryFn: () => fetchRoleSnapshot("ADVERTISER"),
    enabled,
  });
}

export function useAuditorRoleQuery(enabled = true) {
  return useQuery({
    queryKey: ["role", "auditor"],
    queryFn: () => fetchRoleSnapshot("AUDITOR"),
    enabled,
  });
}

export function useAdminRoleQuery(enabled = true) {
  return useQuery({
    queryKey: ["role", "admin"],
    queryFn: () => fetchRoleSnapshot("ADMIN"),
    enabled,
  });
}

export function RoleQueryBridge() {
  useAffiliateRoleQuery();
  useAdvertiserRoleQuery();
  useAuditorRoleQuery();
  useAdminRoleQuery();
  return null;
}
