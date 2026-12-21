import { useState, useEffect } from "react";
import { getRole } from "../lib/stellar";
import { Copy, Check } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";
import { ThemeToggle } from "../components/shared/ThemeToggle";
import { UserMenu } from "../components/shared/UserMenu";
import logo from "../assets/logo2.png";
import { Button } from "../components/ui/button";
import { useWeb3 } from "../hooks/useWeb3";
import { useDashboardCache } from "../hooks/useDashboardCache";
import { Megaphone, Users, Eye, ArrowRight, Shield, CheckCircle2, ShieldAlert } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface DashboardProps {
  onNavigate: (page: string) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const {
    userRole,
    updateUserRole,
    isConnected,
    disconnectWallet,
    network,
    xlmBalance,
    connectorType,
    address,
  } = useWeb3();
  const { hydrated, persistMetrics, invalidateCache } = useDashboardCache();
  const [expandedRole, setExpandedRole] = useState<string | null>(null);
  const [hoveredRole, setHoveredRole] = useState<string | null>(null);
  const [isSigning, setIsSigning] = useState(false);
  const [onChainRole, setOnChainRole] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [roleWarning, setRoleWarning] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function fetchOnChainRole() {
      if (!isConnected || !address) {
        if (isMounted) setOnChainRole(null);
        return;
      }
      try {
        const roleVal = await getRole(address);
        if (!isMounted) return;
        const resolved = String(roleVal).toLowerCase();
        if (resolved.includes("advertiser") || resolved === "1") setOnChainRole("advertiser");
        else if (resolved.includes("auditor") || resolved === "2") setOnChainRole("auditor");
        else setOnChainRole(resolved);
      } catch (err) {
        console.error("Failed to fetch on-chain role:", err);
        if (isMounted) setOnChainRole(null);
      }
    }
    fetchOnChainRole();
    return () => {
      isMounted = false;
    };
  }, [isConnected, address]);

  const handleCopyAddress = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (address) {
      navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleProtectedAction = (roleId: string) => {
    if ((roleId === "advertiser" || roleId === "auditor") && onChainRole !== roleId && onChainRole !== "Admin") {
      setRoleWarning(`Warning: Your address lacks the on-chain ${roleId} role. You may hit Error(Contract, #3) during create_campaign or audit_sale.`);
    }
    void handleConfirmRole(roleId);
  };

  // Reconcile cached metrics with live network data (background sync, zero layout shift)
  useEffect(() => {
    if (!hydrated) return;
    const liveMetrics = {
      ...(userRole ? { userRole } : {}),
      xlmBalance,
      network,
      isConnected,
      connectorType,
    };
    persistMetrics(liveMetrics);
  }, [hydrated, isConnected, network, xlmBalance, connectorType, userRole, persistMetrics]);

  // Invalidate cache on wallet disconnect
  useEffect(() => {
    if (!isConnected) {
      invalidateCache();
    }
  }, [isConnected, invalidateCache]);

  const handleConfirmRole = async (roleId: string) => {
    setIsSigning(true);
    try {
      await updateUserRole(roleId.toUpperCase());
      await persistMetrics({ userRole: roleId.toUpperCase(), isConnected: true });
      onNavigate(roleId);
    } catch (error) {
      console.error("Failed to assume role:", error);
    } finally {
      setIsSigning(false);
    }
  };

  const roles = [
    {
      id: "advertiser",
      title: "Advertiser",
      description: "Launch campaigns, fund rewards, and track partner sales in one place.",
      icon: Megaphone,
      colorClasses: {
        border: "border-indigo-500/50",
        shadow: "shadow-indigo-500/10",
        bgHover: "bg-indigo-600 hover:bg-indigo-700",
        shadowBtn: "shadow-indigo-500/25",
      },
      gradient: "from-indigo-500/20 to-violet-500/5",
      iconColor: "text-indigo-500",
      bgClass: "bg-indigo-50 dark:bg-indigo-900/20",
      features: [
        "Create a campaign in minutes",
        "Review partner sales & conversions",
        "Manage reward payouts",
      ],
      consentText:
        "By continuing as an Advertiser, you can create campaigns and fund affiliate rewards.",
    },
    {
      id: "affiliate",
      title: "Affiliate",
      description: "Join campaigns, share your tracking link, and withdraw your earnings anytime.",
      icon: Users,
      colorClasses: {
        border: "border-emerald-500/50",
        shadow: "shadow-emerald-500/10",
        bgHover: "bg-emerald-600 hover:bg-emerald-700",
        shadowBtn: "shadow-emerald-500/25",
      },
      gradient: "from-emerald-500/20 to-teal-500/5",
      iconColor: "text-emerald-500",
      bgClass: "bg-emerald-50 dark:bg-emerald-900/20",
      features: ["Browse active campaigns", "Share your tracking link", "Withdraw your earnings"],
      consentText:
        "By continuing as an Affiliate, you can join campaigns and claim your earned commissions.",
    },
    {
      id: "auditor",
      title: "Auditor",
      description: "Verify transaction records and compliance reports.",
      icon: Eye,
      colorClasses: {
        border: "border-slate-500/50",
        shadow: "shadow-slate-500/10",
        bgHover: "bg-slate-600 hover:bg-slate-700",
        shadowBtn: "shadow-slate-500/25",
      },
      gradient: "from-slate-500/20 to-zinc-500/5",
      iconColor: "text-slate-500",
      bgClass: "bg-slate-100 dark:bg-slate-800/40",
      features: ["Verify transaction records", "Compliance checks", "Audit trail review"],
      consentText: "Compliance verification access for authorized auditors.",
    },
    {
      id: "admin",
      title: "Admin",
      description: "Platform safety controls, emergency pause, and audit oversight.",
      icon: ShieldAlert,
      colorClasses: {
        border: "border-rose-500/50",
        shadow: "shadow-rose-500/10",
        bgHover: "bg-rose-600 hover:bg-rose-700",
        shadowBtn: "shadow-rose-500/25",
      },
      gradient: "from-rose-500/20 to-red-500/5",
      iconColor: "text-rose-500",
      bgClass: "bg-rose-50 dark:bg-rose-900/20",
      features: ["Platform safety controls", "Emergency pause", "Security audit trail"],
      consentText: "Administrative access for platform-wide safety controls.",
    },
  ];

  const getBgClass = () => {
    if (hoveredRole === "advertiser" || expandedRole === "advertiser")
      return "bg-indigo-50/50 dark:bg-indigo-950/20";
    if (hoveredRole === "affiliate" || expandedRole === "affiliate")
      return "bg-emerald-50/50 dark:bg-emerald-950/20";
    if (hoveredRole === "auditor" || expandedRole === "auditor")
      return "bg-slate-100/50 dark:bg-slate-900/30";
    if (hoveredRole === "admin" || expandedRole === "admin") return "bg-rose-950/20";
    return "bg-slate-50 dark:bg-[#09090b]";
  };

  return (
    <div
      className={`min-h-screen font-sans selection:bg-indigo-500/30 pb-20 transition-colors duration-700 ${getBgClass()}`}
    >
      {/* Minimal Role Page Top Bar (no nav links or developer HUD) */}
      <div className="border-b border-slate-200/70 dark:border-zinc-800/70 bg-white/70 dark:bg-zinc-900/70 backdrop-blur-xl sticky top-0 z-50">
        <div className="container mx-auto px-4 py-3 flex justify-between items-center max-w-5xl">
          <div className="flex items-center gap-2.5">
            <img src={logo} alt="StormSale Logo" className="h-9 sm:h-10 w-auto object-contain" />
            <span className="text-lg font-black tracking-tight text-zinc-900 dark:text-white">
              StormSale
            </span>
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3">
            <ThemeToggle />
            {isConnected && <UserMenu onNavigate={onNavigate} />}
            {isConnected && (
              <Button
                onClick={() => disconnectWallet()}
                variant="outline"
                size="sm"
                aria-label="Disconnect"
                className="h-9 px-3 rounded-xl font-semibold text-xs"
              >
                Sign Out
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 pt-10 sm:pt-14 max-w-5xl">
        {/* Title */}
        <div className="mb-8 sm:mb-10">
          <h1 className="text-3xl sm:text-4xl font-black tracking-tighter mb-2 text-zinc-900 dark:text-white">
            Select Your Role
          </h1>
          <p className="text-sm sm:text-base text-zinc-500 dark:text-zinc-400 font-medium max-w-xl">
            Pick how you want to use StormSale today — launch a campaign as an Advertiser or earn
            commissions as an Affiliate.
          </p>
          {isConnected && address && (
            <div className="mt-4 p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
              <div>
                <span className="text-xs font-bold text-zinc-500 uppercase tracking-wider block mb-0.5">Connected Testnet Account</span>
                <span className="font-mono text-xs text-zinc-800 dark:text-zinc-200">{address}</span>
        </div>
              <Button
                variant="outline"
                size="sm"
                onClick={handleCopyAddress}
                className="rounded-xl gap-2 text-xs font-semibold"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Copied Address!" : "Copy Address for Admin"}
              </Button>
            </div>
          )}
          {roleWarning && (
            <div className="mt-4 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center justify-between">
              <span>{roleWarning}</span>
              <button onClick={() => setRoleWarning(null)} className="ml-3 text-amber-800 dark:text-amber-200 font-black">×</button>
            </div>
          )}
        </div>

        {/* Role Cards Grid (2x2 balanced layout: primary roles top, compliance/admin bottom) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-5xl">
          {roles.map((role, index) => {
            const IconComponent = role.icon;
            const isQuickEntry = role.id === "advertiser" || role.id === "affiliate";
            const isExpanded = !isQuickEntry && expandedRole === role.id;

            return (
              <motion.div
                key={role.id}
                layout
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: index * 0.1 }}
              >
                <Card
                  className={`group relative h-full flex flex-col overflow-hidden border transition-all duration-500 bg-white dark:bg-zinc-900/80 rounded-[2rem] shadow-sm hover:shadow-2xl cursor-pointer ${isExpanded ? `${role.colorClasses.border} ${role.colorClasses.shadow}` : "border-slate-200 dark:border-zinc-800"}`}
                  onClick={() => {
                    if (isQuickEntry) {
                      void handleConfirmRole(role.id);
                    } else if (!isExpanded) {
                      setExpandedRole(role.id);
                    }
                  }}
                  onMouseEnter={() => setHoveredRole(role.id)}
                  onMouseLeave={() => setHoveredRole(null)}
                >
                  {/* Background Gradient */}
                  <div
                    className={`absolute top-0 right-0 w-64 h-64 bg-gradient-to-br ${role.gradient} blur-[60px] rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-700 pointer-events-none`}
                  ></div>

                  {/* Header */}
                  <CardHeader className="relative z-10 p-8 pb-4">
                    <div className="flex items-center justify-between mb-8">
                      <div
                        className={`w-14 h-14 ${role.bgClass} rounded-2xl flex items-center justify-center group-hover:scale-110 transition-transform duration-500 shadow-inner`}
                      >
                        <IconComponent className={`w-7 h-7 ${role.iconColor}`} />
                      </div>

                      <div className="flex items-center gap-2">
                        {(role.id === "advertiser" || role.id === "auditor") && isConnected && (
                          <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wider ${onChainRole === role.id ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30" : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30"}`}>
                            {onChainRole === role.id ? "Authorized On-Chain" : "Role Approval Needed"}
                          </span>
                        )}
                      {isExpanded ? (
                        <div className="bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-bold px-3 py-1.5 rounded-full flex items-center">
                          Active Selection
                        </div>
                      ) : (
                        <ArrowRight className="w-5 h-5 text-zinc-300 dark:text-zinc-600 group-hover:text-zinc-900 dark:group-hover:text-white transition-colors" />
                      )}
                    </div>
                    </div>

                    <CardTitle className="text-3xl font-black text-zinc-900 dark:text-white mb-3">
                      {role.title}
                    </CardTitle>
                    <CardDescription className="text-base text-zinc-500 dark:text-zinc-400 font-medium leading-relaxed">
                      {role.description}
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="relative z-10 px-8 pb-8 flex flex-col flex-1">
                    {/* Features List */}
                    <ul className="space-y-4 mb-8 flex-1 mt-4">
                      {role.features.map((feature, idx) => (
                        <li
                          key={idx}
                          className="flex items-center text-sm font-bold text-zinc-700 dark:text-zinc-300"
                        >
                          <CheckCircle2 className={`w-4 h-4 ${role.iconColor} mr-3 shrink-0`} />
                          {feature}
                        </li>
                      ))}
                    </ul>

                    {/* Direct 1-click entry for core testing personas; confirmation box for privileged roles */}
                    {isQuickEntry ? (
                      <Button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleProtectedAction(role.id);
                        }}
                        disabled={isSigning}
                        className={`w-full h-12 rounded-xl font-bold text-white shadow-lg ${role.colorClasses.bgHover} ${role.colorClasses.shadowBtn}`}
                      >
                        {isSigning ? "Opening..." : `Enter ${role.title}`}
                        <ArrowRight className="w-4 h-4 ml-2" />
                      </Button>
                    ) : (
                      <AnimatePresence>
                        {isExpanded && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            className="overflow-hidden"
                          >
                            <div className="pt-6 border-t border-slate-100 dark:border-zinc-800">
                              <div className="flex items-start space-x-3 p-4 bg-slate-50 dark:bg-zinc-950 rounded-2xl border border-slate-200 dark:border-zinc-800 mb-6">
                                <Shield className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 leading-relaxed">
                                  {role.consentText}
                                </p>
                              </div>

                              <div className="flex space-x-3">
                                <Button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedRole(null);
                                  }}
                                  variant="outline"
                                  className="flex-1 h-12 rounded-xl font-bold"
                                >
                                  Cancel
                                </Button>
                                <Button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleProtectedAction(role.id);
                                  }}
                                  disabled={isSigning}
                                  className={`flex-[2] h-12 rounded-xl font-bold text-white shadow-lg ${role.colorClasses.bgHover} ${role.colorClasses.shadowBtn}`}
                                >
                                  {isSigning ? "Opening..." : `Enter ${role.title}`}
                                </Button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    )}
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
