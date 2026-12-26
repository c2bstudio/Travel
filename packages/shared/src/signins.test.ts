import { describe, expect, it } from "vitest";
import { SignInLeft, signIns, swapIn } from "./signins";

/** A store whose claim or token write waits until the test lets it go. */
function phone() {
  const gates: (() => void)[] = [];
  const state = { owner: "", token: "" };
  const wait = () => new Promise<void>((go) => gates.push(go));
  const account = (name: string, slow?: "claim" | "keep") => ({
    claim: async (wanted: () => boolean) => {
      if (slow === "claim") await wait();
      if (!wanted()) throw new Error("not wanted");
      state.owner = name;
    },
    keep: async () => {
      if (slow === "keep") await wait();
      state.token = name;
    },
    drop: async () => void (state.token = ""),
  });
  const release = async () => {
    await new Promise((r) => setTimeout(r));
    gates.shift()!();
  };
  return { state, account, release };
}

describe("sign-ins", () => {
  it("changes nothing when the screen is left while the store changes hands", async () => {
    const gate = signIns();
    const { state, account, release } = phone();
    const a = gate.begin()(account("a", "claim"));
    const refused = expect(a).rejects.toThrow(SignInLeft);
    await new Promise((r) => setTimeout(r));
    gate.abandon();
    await release();
    await refused;
    expect(state).toEqual({ owner: "", token: "" });
  });

  it("drops the token when the screen is left while it is written", async () => {
    const gate = signIns();
    const { state, account, release } = phone();
    const a = gate.begin()(account("a", "keep"));
    const refused = expect(a).rejects.toThrow(SignInLeft);
    await new Promise((r) => setTimeout(r));
    gate.abandon();
    await release();
    await refused;
    expect(state.token).toBe("");
  });

  it("replaces nothing when the screen is left after the check, while the new store is written", async () => {
    const gate = signIns();
    const did: string[] = [];
    let written = () => {};
    const done = gate.begin()({
      claim: (wanted) => swapIn({
        write: () => new Promise<void>((go) => (written = go)),
        move: () => void did.push("replaced"),
        discard: () => void did.push("discarded"),
      }, wanted),
      keep: async () => void did.push("kept"),
      drop: async () => {},
    });
    const refused = expect(done).rejects.toThrow(SignInLeft);
    await new Promise((r) => setTimeout(r));
    gate.abandon();
    written();
    await refused;
    expect(did).toEqual(["discarded"]);
  });

  it("lets nothing run between the last check and the replacement", async () => {
    const did: string[] = [];
    await swapIn({ write: async () => {}, move: () => void did.push("replaced"), discard: () => {} }, () => {
      queueMicrotask(() => did.push("anything else"));
      return true;
    });
    expect(did).toEqual(["replaced", "anything else"]);
  });

  it("removes a token from a write that failed, trying the removal twice", async () => {
    const { state, account } = phone();
    let tries = 0;
    const done = signIns().begin()({
      ...account("a"),
      keep: async () => { state.token = "a"; throw new Error("disk"); },
      drop: async () => { if (++tries === 1) throw new Error("busy"); state.token = ""; },
    });
    await expect(done).rejects.toThrow("disk");
    expect([tries, state.token]).toEqual([2, ""]);
  });

  it("lets a newer sign-in write last over a slow older one", async () => {
    const gate = signIns();
    const { state, account, release } = phone();
    const a = gate.begin()(account("a", "keep"));
    const refused = expect(a).rejects.toThrow(SignInLeft);
    await new Promise((r) => setTimeout(r));
    const b = gate.begin()(account("b"));
    await release();
    await refused;
    await b;
    expect(state).toEqual({ owner: "b", token: "b" });
  });
});
