// How long discover takes with many searches at once: the handler and the database, without the network.
// Usage: npm run load:test   (needs `npm run db:up` and imported places)
import { app } from "../src/app";
import { pool } from "../src/db";
import { resetLimits } from "../src/http";

const TOTAL = 500;
const AT_ONCE = 25; // five times the expected peak of five searches in flight
const spots = [[15.4909, 73.8278], [15.5553, 73.7517], [8.7379, 76.7163]];
const kinds = ["attraction", "restaurant", "stay", "petrol", "hospital"];

const times: number[] = [];
let failed = 0;
let next = 0;
async function worker() {
  while (next < TOTAL) {
    const i = next++;
    const [lat, lng] = spots[i % spots.length]!;
    resetLimits(); // the per-address limit is tested elsewhere; here every request must do the real work
    const start = performance.now();
    const res = await app.request(`/v1/discover?lat=${lat}&lng=${lng}&category=${kinds[i % kinds.length]}`);
    times.push(performance.now() - start);
    if (res.status !== 200) failed++;
  }
}

const begun = performance.now();
await Promise.all(Array.from({ length: AT_ONCE }, worker));
times.sort((a, b) => a - b);
const at = (p: number) => Math.round(times[Math.floor((times.length - 1) * p)]!);
console.log(`${TOTAL} searches, ${AT_ONCE} at once: ${Math.round(TOTAL / ((performance.now() - begun) / 1000))}/s, median ${at(0.5)} ms, p95 ${at(0.95)} ms, worst ${at(1)} ms, failed ${failed}`);
await pool.end();
if (failed || at(0.95) > 1500) process.exitCode = 1; // the plan's limit for an uncached search
