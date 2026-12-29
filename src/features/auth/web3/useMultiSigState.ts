import { useCallback, useState } from "react";
import { inspectMultiSigAccount, type MultiSigAccountInfo } from "../../../lib/multisig";

export function useMultiSigState(userAddress: string | null) {
  const [multiSigInfo, setMultiSigInfo] = useState<MultiSigAccountInfo | null>(null);
  const [isMultiSigModalOpen, setIsMultiSigModalOpen] = useState(false);
  const [activeMultiSigXdr, setActiveMultiSigXdr] = useState<string | null>(null);
  const [activeMultiSigDescription, setActiveMultiSigDescription] = useState<string | null>(null);

  const openMultiSigModal = useCallback((initialXdr?: string, actionDescription?: string) => {
    if (initialXdr !== undefined) setActiveMultiSigXdr(initialXdr);
    if (actionDescription !== undefined) setActiveMultiSigDescription(actionDescription);
    setIsMultiSigModalOpen(true);
  }, []);

  const closeMultiSigModal = useCallback(() => {
    setIsMultiSigModalOpen(false);
  }, []);

  const refreshMultiSigInfo = useCallback(
    async (
      targetAddress?: string,
      shouldCommit?: () => boolean,
      options?: { throwOnError?: boolean },
    ) => {
      const addr = targetAddress || userAddress;
      if (!addr) {
        if (!shouldCommit || shouldCommit()) {
          setMultiSigInfo(null);
        }
        return null;
      }
      try {
        const info = await inspectMultiSigAccount(addr, undefined, options);
        if (!shouldCommit || shouldCommit()) {
          setMultiSigInfo(info);
        }
        return info;
      } catch (err) {
        console.warn("Could not inspect multi-sig account info:", err);
        if (options?.throwOnError) {
          throw err instanceof Error ? err : new Error("Could not inspect multi-sig account info.");
        }
        return null;
      }
    },
    [userAddress],
  );

  const resetMultiSig = useCallback(() => {
    setMultiSigInfo(null);
    setIsMultiSigModalOpen(false);
    setActiveMultiSigXdr(null);
    setActiveMultiSigDescription(null);
  }, []);

  return {
    multiSigInfo,
    isMultiSigAccount: !!(multiSigInfo && multiSigInfo.isMultiSig),
    isMultiSigModalOpen,
    activeMultiSigXdr,
    activeMultiSigDescription,
    openMultiSigModal,
    closeMultiSigModal,
    refreshMultiSigInfo,
    resetMultiSig,
  };
}
