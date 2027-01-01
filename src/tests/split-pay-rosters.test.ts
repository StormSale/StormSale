import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  ROSTERS_STORAGE_KEY,
  loadTeamRosters,
  saveTeamRosters,
  validateRosterRecipients,
  type TeamRoster,
} from "../pages/SplitPay";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe("SplitPay encrypted Team Rosters", () => {
  it("encrypts, saves, and decrypts team rosters across sessions", async () => {
    const storage = createMemoryStorage();
    const addr1 = Keypair.random().publicKey();
    const addr2 = Keypair.random().publicKey();

    const rosters: TeamRoster[] = [
      {
        id: "roster-1",
        name: "SCF Tranche 1",
        recipients: [
          { address: addr1, label: "Lead", bps: 6000 },
          { address: addr2, label: "Contributor", bps: 4000 },
        ],
        updatedAt: "2026-12-18T12:00:00.000Z",
      },
    ];

    await saveTeamRosters(rosters, storage);

    const rawStored = storage.getItem(ROSTERS_STORAGE_KEY);
    expect(rawStored).toBeTruthy();
    expect(rawStored).not.toContain(addr1);

    const loaded = await loadTeamRosters(storage);
    expect(loaded).toEqual(rosters);
  });

  it("validates saved recipient addresses on load", () => {
    const validAddr = Keypair.random().publicKey();
    const result = validateRosterRecipients([
      { address: validAddr, label: "Valid", bps: 5000 },
      { address: "teammate*lobstr.co", label: "Fed", bps: 2500 },
      { address: "not-a-valid-address", label: "Invalid", bps: 2500 },
    ]);

    expect(result.valid).toBe(false);
    expect(result.invalidIndices).toEqual([2]);
  });
});
