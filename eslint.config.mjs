import parser from "@typescript-eslint/parser";

const rules = {
  "no-debugger": "error",
  "no-unreachable": "error",
  "valid-typeof": "error",
  "no-constant-condition": "error",
};
export default [
  { ignores: ["dist/**"] },
  {
    files: ["**/*.{js,cjs}"],
    languageOptions: { ecmaVersion: 2022 },
    rules: { ...rules, "no-unused-vars": ["error", { args: "after-used" }] },
  },
  { files: ["src/**/*.ts"], languageOptions: { parser }, rules },
];
