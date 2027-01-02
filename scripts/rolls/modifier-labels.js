// =========================
// MTROL - NOMBRES DE LOS BONIFICADORES
// =========================
// Presentación: dice de qué referencia de la fórmula sale cada número que la
// tirada ya sumó. No tira, no escribe y no cambia la fórmula.
// =========================

import { splitTopLevelTerms } from "./attribute-roll-formula.js";

const REFERENCE = /^@([A-Za-z0-9_.-]+)$/;
// Una competencia o un atributo con dado llegan a la fórmula como «1d8 + 3» o «(1d10[…] + 5)».
const DIE_AND_BONUS = /^\(?\s*\d*d\d+(?:\[[^\]]*\])?\s*([+-])\s*(\d+(?:\.\d+)?)\s*\)?$/i;

function readValue(data, path) {
  const value = path.split(".").reduce((node, key) => node?.[key], data);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (Number.isFinite(Number(text))) return Number(text);
  const match = DIE_AND_BONUS.exec(text);
  return match ? Number(match[2]) * (match[1] === "-" ? -1 : 1) : null;
}

function readLabel(labels, path) {
  const source = path.startsWith("atributosTirada.") ? path.replace("atributosTirada.", "atributos.") : path;
  const text = String(labels?.[source] ?? "").split(" — ")[0].replace(/^@/, "").trim().toLocaleLowerCase("es");
  return text ? text.charAt(0).toLocaleUpperCase("es") + text.slice(1) : "";
}

/** `[{ label, value }]` de las referencias que suman o restan en el primer nivel, en su orden. */
export function describeModifierSources(formula, data = {}, labels = {}) {
  return (splitTopLevelTerms(String(formula ?? "")) ?? []).flatMap(({ sign, text }) => {
    const path = REFERENCE.exec(text)?.[1];
    if (!path) return [];
    const value = readValue(data, path);
    const label = readLabel(labels, path);
    return label && value ? [{ label, value: sign * value }] : [];
  });
}
