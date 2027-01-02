// @vitest-environment node
// Node environment: XDR serialization rejects jsdom-realm Uint8Arrays.
import { describe, it, expect } from "vitest";
import { Address, Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACT_ROLES, encodeRoleTypeScVal } from "../lib/stellar";

describe("RoleType encoding (grant_role)", () => {
  it("encodes roles as the contract's unit enum: Vec[Symbol(name)]", () => {
    for (const role of CONTRACT_ROLES) {
      const val = encodeRoleTypeScVal(role.toLowerCase());
      const decoded = scValToNative(xdr.ScVal.fromXDR(val.toXDR("base64"), "base64"));
      expect(decoded).toEqual([role]);
    }
  });

  it("rejects roles the contract does not define", () => {
    expect(() => encodeRoleTypeScVal("Owner")).toThrow(/Unknown role/);
  });

  it("serializes inside a full grant_role argument list", () => {
    const args = [
      new Address(Keypair.random().publicKey()).toScVal(),
      new Address(Keypair.random().publicKey()).toScVal(),
      encodeRoleTypeScVal("Auditor"),
    ];
    expect(() => xdr.ScVal.scvVec(args).toXDR("base64")).not.toThrow();
  });
});
