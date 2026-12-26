// Which sign-in may keep its session on the phone: only the newest, and not one whose screen was left.

export class SignInLeft extends Error {
  constructor() {
    super("That sign-in was left before it finished");
  }
}

/** Writes beside, then moves into place. Nothing is replaced once the change is no longer wanted. */
export async function swapIn(draft: { write(): Promise<unknown>; move(): void; discard(): void }, wanted: () => boolean) {
  await draft.write();
  if (!wanted()) {
    draft.discard(); // left behind, it could be read as the only copy
    throw new SignInLeft();
  }
  draft.move(); // synchronous, so nothing can leave between the check and the replacement
}

type Stores = {
  /** Hands the saved data to this account. It asks `wanted` at the moment of the change, and throws instead of changing. */
  claim(wanted: () => boolean): Promise<unknown>;
  keep(): Promise<unknown>;
  drop(): Promise<unknown>;
};

export function signIns() {
  let newest = 0;
  let committing: Promise<unknown> = Promise.resolve(); // one is stored at a time, so a newer one writes last
  return {
    abandon: () => void newest++,
    /** Call before the request is sent; call what it returns with the answer. */
    begin() {
      const mine = ++newest;
      const wanted = () => mine === newest;
      const check = () => { if (!wanted()) throw new SignInLeft(); };
      return ({ claim, keep, drop }: Stores): Promise<void> => {
        const done = committing.then(async () => {
          check();
          try {
            await claim(wanted);
          } catch (e) {
            check();
            throw e;
          }
          check();
          try {
            await keep();
            check(); // left while the token was being written
          } catch (e) {
            // a write that failed may still have landed; removing is tried twice
            await drop().catch(drop).catch(() => {});
            check();
            throw e;
          }
        });
        committing = done.catch(() => {});
        return done;
      };
    },
  };
}
