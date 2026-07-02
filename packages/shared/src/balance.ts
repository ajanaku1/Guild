import { createPublicClient, http, erc20Abi, getAddress, type Address } from 'viem';
import { base } from 'viem/chains';
import { fromMicro } from './spendGuard.js';

/** USDC on Base mainnet (6 decimals). */
export const USDC_ADDRESS: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

/**
 * Read an agent's USDC balance on Base, as a 6-dp USDC string, for the spend
 * guard's pre-flight purse check.
 */
export async function readUsdcBalance(rpcURL: string, wallet: string): Promise<string> {
  const client = createPublicClient({ chain: base, transport: http(rpcURL) });
  const raw = await client.readContract({
    address: USDC_ADDRESS,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [getAddress(wallet)],
  });
  return fromMicro(raw);
}
