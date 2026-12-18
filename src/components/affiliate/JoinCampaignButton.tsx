import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { InputField } from "../../components/ui/input-group";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { useWeb3 } from "../../hooks/useWeb3";
import { useNotification } from "../../context/NotificationContext";
import { joinCampaignSchema, getFieldErrors } from "../../lib/validation";
import { enrollInCampaign, type CampaignEnrollment } from "../../lib/campaignEnrollment";
import { Check, Copy, Link2, Users, Zap, Shield } from "lucide-react";

/**
 * Join a live Soroban campaign (#711).
 *
 * The affiliate enters the numeric on-chain campaign id; enrollment verifies
 * the campaign is active on-chain, registers the wallet with the backend as
 * an affiliate, and only then displays the referral link. Any failure —
 * wallet disconnected, campaign missing/inactive, RPC or backend error —
 * shows a clear error and issues no link.
 */
export const JoinCampaignButton = () => {
  const [campaignId, setCampaignId] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [enrollment, setEnrollment] = useState<CampaignEnrollment | null>(null);
  const [copied, setCopied] = useState(false);

  const { userAddress, isConnected } = useWeb3();
  const { showNotification } = useNotification();

  // A referral link credits the wallet it was issued to (`ref=`), so it must
  // not survive an account switch (same guard as CampaignApplication).
  const [linkOwner, setLinkOwner] = useState(userAddress);
  if (linkOwner !== userAddress) {
    setLinkOwner(userAddress);
    setEnrollment(null);
    setCopied(false);
  }

  const handleJoinCampaign = async () => {
    setErrors({});
    setEnrollment(null);
    setCopied(false);

    const result = joinCampaignSchema.safeParse({ campaignId });

    if (!result.success) {
      setErrors(getFieldErrors(result.error));
      return;
    }

    if (!isConnected || !userAddress) {
      showNotification({
        type: "error",
        title: "Wallet Not Connected",
        message: "Please connect your Stellar wallet before joining a campaign.",
      });
      return;
    }

    setIsLoading(true);
    try {
      const enrolled = await enrollInCampaign({
        campaignId: result.data.campaignId,
        userAddress,
      });
      setEnrollment(enrolled);
      showNotification({
        type: "success",
        title: "Campaign Joined!",
        message: `You are enrolled in campaign #${enrolled.campaign.campaignId}. Share your referral link to start earning.`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error joining campaign";
      console.error("Error joining campaign:", error);
      setErrors({ campaignId: message });
      showNotification({
        type: "error",
        title: "Failed to Join",
        message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopyLink = async () => {
    if (!enrollment) return;
    try {
      await navigator.clipboard.writeText(enrollment.referralLink);
      setCopied(true);
    } catch {
      showNotification({
        type: "warning",
        title: "Copy Failed",
        message: "Select the referral link and copy it manually.",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-extrabold text-zinc-900 dark:text-white tracking-tight">
          Join Campaign
        </h2>
        <p className="text-zinc-500 dark:text-zinc-400 mt-2 font-medium">
          Enter a live campaign ID to register as an affiliate
        </p>
      </div>

      <Card className="border border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900/50 rounded-3xl max-w-2xl">
        <CardHeader className="pt-8 px-8 pb-6 border-b border-slate-100 dark:border-zinc-800/50">
          <div className="flex items-center space-x-4">
            <div className="w-14 h-14 bg-zinc-900 dark:bg-indigo-600 rounded-xl flex items-center justify-center shadow-md">
              <Users className="w-7 h-7 text-white" />
            </div>
            <div>
              <CardTitle className="text-2xl font-bold text-zinc-900 dark:text-white">
                Join Affiliate Program
              </CardTitle>
              <CardDescription className="text-zinc-500 dark:text-zinc-400 mt-1">
                We verify the campaign is active on Stellar, register your wallet, and issue your
                referral link
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-8 pb-8 pt-6 space-y-6">
          <InputField
            label="Campaign ID"
            description="The numeric on-chain campaign ID shared by the advertiser or StormSale marketplace."
            error={errors.campaignId}
            required
          >
            <Input
              id="campaignId"
              inputMode="numeric"
              value={campaignId}
              onChange={(e) => {
                setCampaignId(e.target.value);
                setErrors({});
                setEnrollment(null);
                setCopied(false);
              }}
              placeholder="Campaign ID, e.g. 1042"
              variant={errors.campaignId ? "error" : "default"}
              className="h-12 border-slate-200 dark:border-zinc-800 focus:ring-indigo-600 dark:focus:ring-indigo-500 rounded-xl bg-slate-50 dark:bg-zinc-950 font-mono"
            />
          </InputField>

          {/* Info block */}
          <div className="bg-indigo-50 dark:bg-indigo-500/10 p-5 rounded-2xl border border-indigo-100 dark:border-indigo-500/20">
            <div className="flex items-start gap-3">
              <Shield className="w-5 h-5 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div>
                <p className="font-bold text-indigo-900 dark:text-indigo-300 text-sm">
                  What happens next?
                </p>
                <p className="text-xs font-medium text-indigo-700 dark:text-indigo-400 mt-1 leading-relaxed">
                  The campaign is checked live on the Soroban escrow contract and your wallet is
                  registered as an affiliate. The advertiser can then log sales attributed to you,
                  and you can claim commissions after the clearing period.
                </p>
              </div>
            </div>
          </div>

          <Button
            onClick={handleJoinCampaign}
            disabled={!campaignId.trim()}
            loading={isLoading}
            cooldown
            className="w-full h-14 bg-zinc-900 hover:bg-zinc-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white font-bold text-lg rounded-xl shadow-md transition-all"
          >
            {isLoading ? (
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Verifying Campaign...
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Zap className="w-5 h-5" />
                Join Campaign
              </div>
            )}
          </Button>

          {enrollment && (
            <div className="bg-emerald-50 dark:bg-emerald-500/10 p-5 rounded-2xl border border-emerald-100 dark:border-emerald-500/20 space-y-3">
              <div className="flex items-start gap-3">
                <Link2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                <div>
                  <p className="font-bold text-emerald-900 dark:text-emerald-300 text-sm">
                    You&apos;re enrolled in campaign #{enrollment.campaign.campaignId}
                  </p>
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mt-1">
                    Share your referral link — sales through it are attributed to your wallet.
                  </p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  id="referralLink"
                  aria-label="Your referral link"
                  readOnly
                  value={enrollment.referralLink}
                  onFocus={(e) => e.target.select()}
                  className="h-11 flex-1 border-emerald-200 dark:border-emerald-500/30 rounded-xl bg-white dark:bg-zinc-950 font-mono text-xs"
                />
                <Button
                  type="button"
                  onClick={handleCopyLink}
                  className="h-11 rounded-xl font-semibold px-5"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? "Copied" : "Copy Link"}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
