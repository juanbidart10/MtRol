// R10 (movimiento multijugador, runtime 7kA5WQm09HrGkzRH) — el paso genérico
// recoverTransactionReceipts del RecoveryCoordinator no debe tocar receipts de
// movimiento: su dueño es recoverMovementTransactions (re-ejecución idempotente
// por transactionId vía TransactionCoordinator). Un pase de recovery durante un
// movement.commit VIVO (p. ej. esperando POSITION_SYNC) lo marcaba
// recovery-required/authority-restarted-during-transaction y el receipt quedaba
// huérfano tras la confirmación de la operación viva.
import test from "node:test";
import assert from "node:assert/strict";

import { RuntimeRepository, createDefaultRuntime } from "../scripts/runtime/runtime-repository.js";
import { ReceiptStore, setReceiptInRuntime } from "../scripts/runtime/receipt-store.js";
import { RecoveryCoordinator } from "../scripts/runtime/recovery-coordinator.js";
import { TransactionCoordinator } from "../scripts/runtime/transaction-coordinator.js";

function createCombat(runtime = createDefaultRuntime()) {
  return {
    id: "combat-r10",
    uuid: "Combat.combat-r10",
    flags: { mtrol: { runtime: structuredClone(runtime) } },
    async update(change) {
      this.flags.mtrol.runtime = structuredClone(change["flags.mtrol.runtime"]);
      return this;
    }
  };
}

function setup(runtime) {
  const combat = createCombat(runtime);
  const repository = new RuntimeRepository();
  const receipts = new ReceiptStore({ repository });
  const recovery = new RecoveryCoordinator({ repository, receiptStore: receipts });
  const notices = [];
  const tc = new TransactionCoordinator({ combatReceiptStore: receipts });
  return { combat, repository, receipts, recovery, notices, tc };
}

for (const command of ["movement.commit", "movement.renounce"]) {
  test(`R10-1 recovery genérico durante ${command} vivo: receipt intacto, una sola aplicación`, async () => {
    const { combat, receipts, recovery, notices, tc } = setup();
    let release;
    const gate = new Promise(done => { release = done; });
    let applies = 0;
    let entered;
    const inApply = new Promise(done => { entered = done; });
    const live = tc.execute({ combat }, {
      transactionId: "move-live", command,
      metadata: { combatantId: "c1", tokenUuid: "Scene.s.Token.t" },
      prepare: async () => ({ combatantId: "c1", stateId: "m1" }),
      apply: async () => { applies += 1; entered(); await gate; return { ok: true, movementSpent: 1 }; }
    });
    await inApply; // equivalente a esperar POSITION_SYNC
    const result = await recovery.recover(combat, {
      authorityUserId: "gm-a", isPrimaryGM: true, notify: message => notices.push(message)
    });
    assert.equal(receipts.get(combat, "move-live").status, "applying",
      "el paso genérico no transiciona un movimiento vivo");
    assert.equal(receipts.get(combat, "move-live").recoveryReason ?? null, null);
    assert.deepEqual(notices, []);
    assert.equal(result.recovered !== false, true);
    release();
    assert.deepEqual(await live, { ok: true, movementSpent: 1 });
    assert.equal(applies, 1);
    assert.equal(receipts.get(combat, "move-live").status, "completed");
  });
}

test("R10-2 movimiento realmente interrumpido: queda para recoverMovementTransactions (sin marcar ni completar)", async () => {
  const runtime = createDefaultRuntime();
  for (const [id, status] of [["m-proc", "processing"], ["m-prep", "prepared"], ["m-apply", "applying"]]) {
    setReceiptInRuntime(runtime, id, {
      transactionId: id, command: "movement.commit", status, prepared: { combatantId: "c1" }
    });
  }
  setReceiptInRuntime(runtime, "m-applied", {
    transactionId: "m-applied", command: "movement.commit", status: "applied", result: { ok: true }
  });
  const { combat, receipts, recovery, notices } = setup(runtime);
  await recovery.recover(combat, { authorityUserId: "gm-a", isPrimaryGM: true, notify: m => notices.push(m) });
  assert.equal(receipts.get(combat, "m-proc").status, "processing");
  assert.equal(receipts.get(combat, "m-prep").status, "prepared");
  assert.equal(receipts.get(combat, "m-apply").status, "applying");
  assert.equal(receipts.get(combat, "m-applied").status, "applied");
  assert.deepEqual(notices, []);
});

test("R10-3 el paso genérico conserva su contrato para dominios no-movimiento", async () => {
  const runtime = createDefaultRuntime();
  setReceiptInRuntime(runtime, "d1", { transactionId: "d1", command: "damage.apply", status: "applying" });
  setReceiptInRuntime(runtime, "s1", { transactionId: "s1", command: "state.apply", status: "applied", result: { ok: 1 } });
  const { combat, receipts, recovery, notices } = setup(runtime);
  await recovery.recover(combat, { authorityUserId: "gm-a", isPrimaryGM: true, notify: m => notices.push(m) });
  assert.equal(receipts.get(combat, "d1").status, "recovery-required");
  assert.equal(receipts.get(combat, "d1").recoveryReason, "authority-restarted-during-transaction");
  assert.equal(receipts.get(combat, "s1").status, "completed");
  assert.equal(notices.length, 1);
});
