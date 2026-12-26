// Bills the server refused stay listed on the phone until the person says they have read it.
import { notSaved } from "./api";
import { ask } from "./Dialog";
import { holder, refusals, seenRefusals } from "./outbox";

// One at a time, from reading the list to forgetting it: the list only grows meanwhile, so
// forgetting as many as were shown forgets exactly those.
let telling = false;
const done = () => { telling = false; };

export async function tellRefused() {
  if (telling) return;
  telling = true;
  const at = holder();
  const refused = await refusals().catch(() => []);
  if (!refused.length || at !== holder()) return done(); // nothing, or the phone changed hands meanwhile
  // closed any other way (the back button, signing out), it is shown again next time
  ask("Bills not saved", notSaved(refused), [{ text: "OK", onPress: () => void seenRefusals(refused.length).catch(() => {}).finally(done) }], { onDismiss: done });
}
