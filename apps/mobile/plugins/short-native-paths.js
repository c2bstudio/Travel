// Windows refuses file paths over 260 characters, which the native build of this monorepo exceeds.
// Builds the C++ in a short folder at the top of the repository and lets CMake shorten long object names.
const { withAppBuildGradle } = require("expo/config-plugins");

const OPENING = /( {4}defaultConfig \{\r?\n)/;
const ADDED = '        externalNativeBuild { cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=200" } }\n';
const STAGING = '\nandroid { externalNativeBuild { cmake { buildStagingDirectory "${rootProject.projectDir}/../../../.cx" } } }\n';

module.exports = (config) => withAppBuildGradle(config, (mod) => {
  const gradle = mod.modResults.contents;
  if (gradle.includes("CMAKE_OBJECT_PATH_MAX")) return mod;
  if (!OPENING.test(gradle)) throw new Error("short-native-paths: build.gradle has no defaultConfig block");
  mod.modResults.contents = gradle.replace(OPENING, `$1${ADDED}`) + STAGING;
  return mod;
});
