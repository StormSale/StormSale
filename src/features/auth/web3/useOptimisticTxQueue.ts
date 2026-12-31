import { useCallback, useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { SupportedEscrowAssetCode } from "../../../config/stellar";
import { rpcFallbackManager } from "../../../lib/rpcFallback";
import { txQueueManager, type TxQueueStatusSummary } from "../../../lib/txQueue";
import { useTransactionAnnouncer } from "../../../context/TransactionAnnouncementContext";
import {
  extractTransactionError,
  extractTransactionHash,
  type OptimisticAction,
  type TransactionAnnouncementAmount,
} from "./types";

interface UseOptimisticTxQueueParams {
  userAddress: string | null;
  setXlmBalance: Dispatch<SetStateAction<string>>;
  setAssetBalances: Dispatch<SetStateAction<Record<SupportedEscrowAssetCode, string>>>;
  setTokenAllowance: Dispatch<SetStateAction<number>>;
  getAccountGeneration?: () => number;
}

export function useOptimisticTxQueue({
  userAddress,
  setXlmBalance,
  setAssetBalances,
  setTokenAllowance,
  getAccountGeneration,
}: UseOptimisticTxQueueParams) {
  const [optimisticActions, setOptimisticActions] = useState<OptimisticAction[]>([]);
  const isOptimisticActive = optimisticActions.some((a) => a.status === "pending");

  const [txQueueStatus, setTxQueueStatus] = useState<TxQueueStatusSummary>(() =>
    txQueueManager.getStatus(),
  );
  const isTxQueueBusy = txQueueStatus.isProcessing || txQueueStatus.pendingCount > 0;
  const { announceTransaction } = useTransactionAnnouncer();

  useEffect(() => {
    txQueueManager.setAccount(userAddress);
    const unsubscribe = txQueueManager.subscribe((status) => {
      setTxQueueStatus(status);
    });
    return unsubscribe;
  }, [userAddress]);

  useEffect(() => {
    // Fresh authoritative sequence per queued transaction (#713). Failures
    // propagate to TxQueueManager, which proceeds without a fabricated
    // sequence; the operation itself fetches the account again when it
    // builds its transaction.
    txQueueManager.sequenceFetcher = async (addr: string) => {
      const server = rpcFallbackManager.getActiveRpcServer();
      const acc = await server.getAccount(addr);
      return acc.sequenceNumber();
    };
  }, []);

  const executeWithOptimismAndQueue = useCallback(
    <T>(
      actionType: string,
      description: string,
      optimisticMutator: () => {
        previousSnapshot: {
          xlmBalance: string;
          assetBalances: Record<SupportedEscrowAssetCode, string>;
          tokenAllowance: number;
        };
      },
      operation: (sequence: string) => Promise<T>,
      amount?: TransactionAnnouncementAmount<T>,
    ): Promise<T> => {
      const actionId = `opt_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
      const originGeneration = getAccountGeneration?.();
      const snapshotStartTime = performance.now();
      const announcementAmount = (result?: T): string | undefined =>
        typeof amount === "function" ? amount(result) : amount;

      const { previousSnapshot } = optimisticMutator();
      const action: OptimisticAction = {
        id: actionId,
        type: actionType,
        description,
        timestamp: Date.now(),
        status: "pending",
        rollbackSnapshot: previousSnapshot,
      };
      setOptimisticActions((prev) => [action, ...prev.slice(0, 19)]);
      announceTransaction({
        status: "submitting",
        stage: "simulating",
        amount: announcementAmount(),
        description,
      });
      console.log(
        `[Optimistic UI] Applied optimistic update for "${description}" in ${(
          performance.now() - snapshotStartTime
        ).toFixed(2)}ms`,
      );

      return (async () => {
        try {
          const result = await txQueueManager.enqueue(actionType, description, async (seq) => {
            announceTransaction({
              status: "submitting",
              stage: "signing",
              amount: announcementAmount(),
              description,
            });
            return await operation(seq);
          });
          const transactionHash = extractTransactionHash(result);
          const resolvedAmount = announcementAmount(result);
          const wasUnsuccessful = Boolean(
            result && typeof result === "object" && "success" in result && result.success === false,
          );

          if (transactionHash) {
            announceTransaction({
              status: "queued",
              stage: "confirming",
              amount: resolvedAmount,
              description,
              transactionHash,
            });
          }

          if (wasUnsuccessful) {
            announceTransaction({
              status: "failed",
              stage: "failed",
              amount: resolvedAmount,
              description,
              transactionHash,
              error: "Transaction was not successful",
            });
          } else {
            announceTransaction({
              status: "confirmed",
              stage: "settled",
              amount: resolvedAmount,
              description,
              transactionHash,
            });
          }

          setOptimisticActions((prev) =>
            prev.map((a) => (a.id === actionId ? { ...a, status: "confirmed" } : a)),
          );
          return result;
        } catch (err: unknown) {
          announceTransaction({
            status: "failed",
            stage: "failed",
            amount: announcementAmount(),
            description,
            error: extractTransactionError(err),
          });
          console.warn(
            `[Optimistic UI] Operation failed, reverting state for "${description}":`,
            err,
          );
          const isSameGeneration =
            !getAccountGeneration || getAccountGeneration() === originGeneration;
          if (isSameGeneration) {
            setXlmBalance(previousSnapshot.xlmBalance);
            setAssetBalances(previousSnapshot.assetBalances);
            setTokenAllowance(previousSnapshot.tokenAllowance);
          }
          setOptimisticActions((prev) =>
            prev.map((a) => (a.id === actionId ? { ...a, status: "reverted" } : a)),
          );
          throw err;
        }
      })();
    },
    [
      announceTransaction,
      getAccountGeneration,
      setAssetBalances,
      setTokenAllowance,
      setXlmBalance,
    ],
  );

  const clearQueueState = useCallback(() => {
    setOptimisticActions([]);
    txQueueManager.clear();
  }, []);

  return {
    optimisticActions,
    isOptimisticActive,
    txQueueStatus,
    isTxQueueBusy,
    executeWithOptimismAndQueue,
    clearQueueState,
  };
}
