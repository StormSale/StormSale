import { useState } from "react";
import { Search, Users } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { adminApi, type AdminUser } from "../api/adminApi";
import { Address, BackendGate, Notice, SectionCard } from "../components/AdminUi";
import { useAdminQuery } from "../hooks/useAdminQuery";
import type { AdminSectionProps } from "./types";

export function UsersSection({ access }: AdminSectionProps) {
  const enabled = Boolean(access.backend.session?.isAdmin);
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [extra, setExtra] = useState<AdminUser[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const page = useAdminQuery(
    async () => {
      const res = await adminApi.users({ search: applied || undefined, limit: 25 });
      setExtra([]);
      setCursor(res.nextCursor);
      return res;
    },
    enabled,
    [applied],
  );

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const res = await adminApi.users({ search: applied || undefined, limit: 25, cursor });
      setExtra((prev) => [...prev, ...res.items]);
      setCursor(res.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const rows = [...(page.data?.items ?? []), ...extra];

  return (
    <SectionCard
      title="Users"
      icon={Users}
      requirement="backend"
      description="Accounts that have signed in to StormSale."
    >
      <BackendGate access={access}>
        <div className="space-y-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setApplied(search.trim());
            }}
          >
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by address"
              aria-label="Search users by address"
              spellCheck={false}
              className="flex-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <Button type="submit" variant="outline">
              <Search className="mr-2 h-4 w-4" /> Search
            </Button>
          </form>
          {page.error && <Notice tone="error">{page.error}</Notice>}
          {page.data && rows.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">No users found.</p>
          )}
          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-zinc-500">
                  <tr className="border-b border-slate-100 dark:border-zinc-800">
                    <th className="py-2 pr-3 font-medium">Account</th>
                    <th className="py-2 pr-3 font-medium">Workspace</th>
                    <th className="py-2 pr-3 font-medium text-right">Campaigns</th>
                    <th className="py-2 pr-3 font-medium text-right">Passkeys</th>
                    <th className="py-2 font-medium">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr
                      key={u.id}
                      className="border-b border-slate-100 dark:border-zinc-800/60 last:border-0"
                    >
                      <td className="py-2.5 pr-3">
                        <Address
                          value={u.walletAddress}
                          className="text-zinc-900 dark:text-white"
                        />
                        {u.isEnvAdmin && (
                          <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                            ADMIN
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-zinc-600 dark:text-zinc-300">
                        {u.workspace.toLowerCase()}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{u.campaigns}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{u.passkeys}</td>
                      <td className="py-2.5 whitespace-nowrap text-zinc-500">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-zinc-500">
            Workspace is the view a user last chose; it grants nothing. Powers come from contract
            roles (see Roles).
          </p>
          {cursor && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadMore()}
              disabled={loadingMore}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          )}
        </div>
      </BackendGate>
    </SectionCard>
  );
}
