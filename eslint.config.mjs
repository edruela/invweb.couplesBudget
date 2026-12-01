import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

/**
 * No hard-coded UI strings: every word shown to people lives in messages/en.json.
 * Only punctuation and separators that aren't words may appear as literals in JSX.
 */
const ALLOWED_LITERALS = [
  "›",
  "·",
  "×",
  "%",
  "—",
  "–",
  "+",
  "−",
  "-",
  "/",
  ":",
  "(",
  ")",
  "…",
  "*",
  "✓",
];

/** Props whose value people read or hear: they must come from translations too. */
const USER_FACING_PROPS = ["aria-label", "aria-description", "placeholder", "title", "alt"];

const noLiteralProps = USER_FACING_PROPS.map((prop) => ({
  selector: `JSXAttribute[name.name='${prop}'] > Literal[value=/[A-Za-z]/]`,
  message: `Hard-coded "${prop}": use a translation from messages/en.json.`,
}));
const noLiteralPropExpressions = USER_FACING_PROPS.map((prop) => ({
  selector: `JSXAttribute[name.name='${prop}'] > JSXExpressionContainer :matches(Literal[value=/[A-Za-z]/]:not(CallExpression > Literal), TemplateElement[value.raw=/[A-Za-z]/]:not(CallExpression > TemplateLiteral > TemplateElement))`,
  message: `Hard-coded "${prop}": use a translation from messages/en.json.`,
}));

/** Text that jsx-no-literals misses: words inside `{cond ? "a" : "b"}`, `{x && "a"}`, `{`a ${b}`}`. */
const CHILD = ":matches(JSXElement, JSXFragment) > JSXExpressionContainer";
const noLiteralChildren = [
  {
    selector: `${CHILD} > :matches(ConditionalExpression, LogicalExpression) > Literal[value=/[A-Za-z]/]`,
    message: "Hard-coded UI text: use a translation from messages/en.json.",
  },
  {
    selector: `${CHILD} > TemplateLiteral > TemplateElement[value.raw=/[A-Za-z]/]`,
    message: "Hard-coded UI text: use a translation from messages/en.json.",
  },
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    files: ["src/app/**/*.tsx", "src/components/**/*.tsx"],
    rules: {
      "react/jsx-no-literals": [
        "error",
        { noStrings: true, allowedStrings: ALLOWED_LITERALS, ignoreProps: true },
      ],
      "no-restricted-syntax": [
        "error",
        ...noLiteralProps,
        ...noLiteralPropExpressions,
        ...noLiteralChildren,
      ],
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "next-env.d.ts",
    "src/generated/**",
    "design-reference/**",
    "playwright-report/**",
    "test-results/**",
    "scripts/**",
    ".claude/**",
    // Semgrep rule test cases: deliberately bad code, never compiled or shipped.
    ".semgrep/**",
  ]),
]);
