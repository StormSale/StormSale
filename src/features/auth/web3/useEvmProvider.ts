import { useCallback, useEffect, useState } from "react";
import {
  addBlockdagChain,
  createSigner,
  getInjectedProvider,
  isBlockdagChain,
  lookupPrimaryName,
  truncateAddress,
  type Eip1193Provider,
  type EvmSigner,
} from "../../../utils/web3";

export function useEvmProvider(userAddress: string | null) {
  const [evmProvider, setEvmProvider] = useState<Eip1193Provider | null>(null);
  const [evmSigner, setEvmSigner] = useState<EvmSigner | null>(null);
  const [evmChainId, setEvmChainId] = useState<string | null>(null);
  const [walletLabel, setWalletLabel] = useState("");

  const bindEvmProvider = useCallback(async (provider: Eip1193Provider) => {
    setEvmProvider(provider);
    const chainId = await provider.request({ method: "eth_chainId" }).catch(() => null);
    setEvmChainId(typeof chainId === "string" ? chainId : null);
    const accounts = await provider.request({ method: "eth_accounts" }).catch(() => []);
    const account = Array.isArray(accounts) && typeof accounts[0] === "string" ? accounts[0] : null;
    setEvmSigner(account ? createSigner(provider, account) : null);
    if (!account) return;
    const name = await lookupPrimaryName(account, provider.request.bind(provider));
    setWalletLabel(name ?? truncateAddress(account));
  }, []);

  useEffect(() => {
    const provider = getInjectedProvider();
    if (!provider) return;
    void bindEvmProvider(provider);
    const onChainChanged = () => {
      void bindEvmProvider(provider);
    };
    const onAccountsChanged = () => {
      void bindEvmProvider(provider);
    };
    provider.on?.("chainChanged", onChainChanged);
    provider.on?.("accountsChanged", onAccountsChanged);
    return () => {
      provider.removeListener?.("chainChanged", onChainChanged);
      provider.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, [bindEvmProvider]);

  useEffect(() => {
    if (!userAddress || userAddress.startsWith("0x")) return;
    setWalletLabel(truncateAddress(userAddress));
  }, [userAddress]);

  const addBlockdagNetwork = useCallback(async () => {
    const provider = evmProvider ?? getInjectedProvider();
    if (!provider) return false;
    const chainId = await addBlockdagChain(provider);
    await bindEvmProvider(provider);
    return isBlockdagChain(chainId);
  }, [bindEvmProvider, evmProvider]);

  return {
    provider: evmProvider,
    signer: evmSigner,
    evmChainId,
    isBlockdagNetwork: isBlockdagChain(evmChainId),
    walletLabel,
    addBlockdagNetwork,
  };
}
