import test from "node:test";
import assert from "node:assert/strict";
import { mtrolEvaluarDadosMtrol } from "../scripts/rolls/dice-engine.js";
import { createDharmaDieId } from "../scripts/rolls/dharma-engine.js";

globalThis.game = { user: {} };
async function check(initial, extras, selected, expected) {
  const queue = [...extras];
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() {
      const [faces, total] = queue.shift();
      assert.equal(this.formula, "1d" + faces);
      this.total = total;
      return this;
    }
  };
  const dice = initial.map(([faces, ...values]) => ({
    faces, results: values.map(result => ({ result: Math.abs(result), active: result > 0 }))
  }));
  const terms = dice.flatMap((die,i) => i ? [{ operator:"+" },die] : [die]);
  const roll = { terms, dice };
  const natural = structuredClone(dice);
  const result = await mtrolEvaluarDadosMtrol(roll, {
    sleep: async () => {},
    dharmaContext: selected.length ? { enabled:true, state:"consumed", receipt:{authorized:true},
      selectedIds:selected.map(([i,j])=>createDharmaDieId(i,j)) } : null
  });
  assert.deepEqual([result.cantidadKarma,result.cantidadDharma,result.pifia,result.dharmaBonus],expected);
  assert.deepEqual(dice,natural);
  assert.equal(queue.length,0);
  assert.equal(result.diceTrace.length,dice.flatMap(d=>d.results).filter(r=>r.active).length);
  return result;
}

test("dos d10 y un d12 pifian, cuenta tres Karma",()=>check([[10,2,2],[12,2]],[],[],[3,0,true,0]));
test("d4, d6 y descartados",()=>check([[4,2],[6,1,2],[8,2,-2],[20,2]],[],[],[3,0,true,0]));
test("pifia inicial y dos cadenas posteriores",()=>check([[10,2,1],[12,1]],[[10,1],[10,2],[12,6]],[],[2,3,true,0]));
test("una cadena fallida no cancela la siguiente",()=>check([[10,1,1]],[[10,2],[10,1],[10,2]],[],[2,3,true,0]));
test("protección completa en 2d10 + 1d12",async()=>{
  const r=await check([[10,1,7],[12,8]],[[10,1],[10,2]],[[0,0]],[0,2,false,1]);
  assert.equal(r.dharmaTraces[0].finalResult,7);
  assert.equal(r.dharmaTraces[0].fumblePrevented,true);
});
test("sin contagio a otro d10 ni d12",()=>check([[10,1,1],[12,2]],[[10,2],[10,2]],[[0,0]],[2,2,true,1]));
test("selección por índice tras pifia",()=>check([[10,2,1],[12,1]],[[10,2],[12,2]],[[0,1],[2,0]],[1,2,true,2]));
test("pifia protegida directa y crítico sin proteger",()=>check([[10,2,1]],[[10,2]],[[0,0]],[1,1,true,1]));
test("1→1→2 sin protección: cuenta la cadena y pifia global",()=>check([[10,1]],[[10,1],[10,2]],[],[1,2,true,0]));
test("dado protegido 1→2: resultado 5",async()=>{
  const r=await check([[10,1]],[[10,2]],[[0,0]],[0,1,false,1]);
  assert.equal(r.totalExtra+r.dharmaBonus,5);
  assert.equal(r.dharmaTraces[0].finalResult,5);
});
test("dado protegido con cadena larga 1→1→1→1→2: +1 una sola vez",async()=>{
  const r=await check([[10,1]],[[10,1],[10,1],[10,1],[10,2]],[[0,0]],[0,4,false,1]);
  assert.equal(r.totalExtra+r.dharmaBonus,11);
});
test("1,1,2: resuelve ambas cadenas aunque la pifia sea el último dado",()=>check([[10,1,1,2]],[[10,3],[10,4]],[],[1,2,true,0]));
