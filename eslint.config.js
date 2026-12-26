import js from "@eslint/js";
import tseslint from "typescript-eslint";

const SQL_CALL = "CallExpression[callee.property.name=/^(query|execute|unsafe|raw)$/]";
const SQL_MSG = "SQL must be parameterised ($1, $2). Never build SQL with template strings or concatenation.";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "no-eval": "error",
      "no-new-func": "error",
      "no-restricted-syntax": [
        "error",
        { selector: `${SQL_CALL} > TemplateLiteral[expressions.length>0]`, message: SQL_MSG },
        { selector: `${SQL_CALL} > BinaryExpression[operator='+']`, message: SQL_MSG },
      ],
    },
  },
  // Expo loads build plugins with require()
  { files: ["apps/mobile/plugins/*.js"], languageOptions: { sourceType: "commonjs", globals: { require: "readonly", module: "readonly" } }, rules: { "@typescript-eslint/no-require-imports": "off" } },
  { files: ["scripts/**/*.mjs"], languageOptions: { globals: { process: "readonly", console: "readonly", URL: "readonly", Buffer: "readonly" } } },
  // React Native takes pictures with require()
  { files: ["apps/mobile/src/**/*.tsx"], rules: { "@typescript-eslint/no-require-imports": ["error", { allow: ["\\.jpg$"] }] } },
  {
    files: ["apps/api/public/**/*.js"],
    languageOptions: { globals: Object.fromEntries(["document", "fetch", "crypto", "confirm", "Intl", "URLSearchParams", "AbortSignal", "FormData", "location", "history", "navigator", "setTimeout", "clearTimeout", "IntersectionObserver", "addEventListener", "localStorage", "URL", "innerWidth", "window", "PublicKeyCredential"].map((n) => [n, "readonly"])) },
  },
);
