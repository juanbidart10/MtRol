// PLAT-01A — QA R3 Gate 2 (Windows): Get-NetTCPConnection sin filas = puerto libre, no excepción.
import test from "node:test";
import assert from "node:assert/strict";
import { windowsProc, windowsListenerScript } from "../tools/qa/lib/real-env.mjs";

test("listener Windows: la consulta trata CmdletizationQuery_NotFound como lista vacía y relanza otros errores", () => {
  const script = windowsListenerScript(30001);
  assert.match(script, /-ErrorAction Stop/);
  assert.match(script, /CmdletizationQuery_NotFound/);
  assert.match(script, /throw/);
  assert.doesNotMatch(script, /SilentlyContinue/);
});

test("listener Windows: puerto libre (salida '[]', exit 0) → []", async () => {
  const proc = windowsProc(async () => "[]\r\n");
  assert.deepEqual(await proc.listeners(30001), []);
});

test("listener Windows: una o varias filas se normalizan", async () => {
  assert.deepEqual(await windowsProc(async () => '[{"pid":10,"address":"::"}]').listeners(30001), [{ pid: 10, address: "::" }]);
  assert.deepEqual(await windowsProc(async () => '{"pid":10,"address":"127.0.0.1"}').listeners(9222), [{ pid: 10, address: "127.0.0.1" }]);
});

test("listener Windows: un error real de consulta se propaga (no se convierte en puerto libre)", async () => {
  const proc = windowsProc(async () => { throw Object.assign(new Error("Command failed"), { code: 1, stderr: "Access denied" }); });
  await assert.rejects(proc.listeners(30001), /Command failed/);
});
