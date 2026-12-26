// Builds the Android app for a phone on the same Wi-Fi as this computer. `npm run apk`
// The address is built into the app, so build again if this computer's address changes.
import { execSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { lanAddress } from "./lan.mjs";

const address = lanAddress();
if (!address) throw new Error("Connect this computer to Wi-Fi or a network cable first");

const app = resolve("apps/mobile");
const android = join(app, "android");
const env = {
  ...process.env,
  NODE_ENV: "production",
  ANDROID_HOME: process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk"),
  EXPO_PUBLIC_API_URL: `http://${address}:8787`,
};
const run = (command, cwd) => execSync(command, { cwd, env, stdio: "inherit" });
const entry = execSync(`node -e "require('expo/scripts/resolveAppEntry')" "${app}" android absolute`, { cwd: app, encoding: "utf8" }).trim();

// the native project is not in git: a fresh checkout makes it first
if (!existsSync(join(android, "gradlew"))) run("npx expo prebuild -p android", app);

// a debug build runs the bundle saved here, so it is written again every time
run(`npx expo export:embed --reset-cache --platform android --dev false --entry-file "${entry}" --bundle-output android/app/src/main/assets/index.android.bundle --assets-dest android/app/src/main/res`, app);
run(`${process.platform === "win32" ? ".\\gradlew.bat" : "./gradlew"} assembleDebug -PreactNativeArchitectures=arm64-v8a,x86_64 --console=plain -q`, android);

const out = join(android, "app", "build", "outputs", "apk", "debug");
copyFileSync(join(out, "app-debug.apk"), join(out, "trailmate-phone.apk"));
console.log(`\nApp: ${join(out, "trailmate-phone.apk")}\nIt reaches this computer at http://${address}:8787. Start the server with: npm run dev:lan`);
