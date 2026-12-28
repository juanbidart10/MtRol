import { readFile } from "node:fs/promises";

const HOJA_FILES = ["hoja-base.css", "hoja-componentes.css", "hoja.css"];
// La hoja sola, o la hoja junto con las interfaces que comparten la biblioteca.
const HOJA_ROOTS = [".mtrol-personaje", ":is(.mtrol-personaje,.mt-ui)"];

/** CSS de la hoja de personaje, en el orden en que lo carga styles/mtrol.css. */
export async function readHojaCss() {
  const sources = await Promise.all(HOJA_FILES.map(name =>
    readFile(new URL(`../../styles/sheets/${name}`, import.meta.url), "utf8")
  ));
  return sources.join("\n");
}

function splitSelectors(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  return [...parts, current.trim()].filter(Boolean);
}

/** Reglas planas: `{ selectors, body, at }`, con `at` = "" o la condición @container/@media. */
export function parseHojaRules(css) {
  const rules = [];
  const stack = [{ prelude: "", body: "" }];
  let token = "";
  let quote = "";
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (quote) {
      token += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      token += char;
    } else if (char === ";") {
      stack.at(-1).body += `${token.trim()};`;
      token = "";
    } else if (char === "{") {
      stack.push({ prelude: token.trim(), body: "" });
      token = "";
    } else if (char === "}") {
      const closed = stack.pop();
      if (token.trim()) closed.body += `${token.trim()};`;
      token = "";
      if (!closed.prelude.startsWith("@") && closed.body) {
        const ancestors = stack.map(level => level.prelude).filter(Boolean);
        const parents = ancestors.filter(level => !level.startsWith("@") && !HOJA_ROOTS.includes(level));
        rules.push({
          selectors: splitSelectors([...parents, closed.prelude].join(" ")),
          body: closed.body,
          at: ancestors.filter(level => level.startsWith("@")).join(" ")
        });
      }
    } else token += char;
  }
  return rules;
}

/** Declaraciones de un selector exacto, en orden de cascada. `at` filtra por condición (por defecto, sin condición). */
export function hojaRule(css, selector, at = "") {
  return parseHojaRules(css)
    .filter(rule => rule.selectors.includes(selector) && (at ? rule.at.includes(at) : rule.at === ""))
    .map(rule => rule.body)
    .join("");
}
