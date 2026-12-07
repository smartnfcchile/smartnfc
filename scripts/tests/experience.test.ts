// SmartNFC Experience (E2): navegación, llavero y ausencia de efectos reales en las demos. Sin base de datos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { keychainId, withKeychain } from "../../lib/experience/navigation";
import { EXPERIENCE_ITEMS, EXPERIENCE_SHARE_URL } from "../../content/experience";

const read = (p: string) => readFileSync(p, "utf8");

test("keychainId acepta identificadores seguros y rechaza el resto", () => {
  assert.equal(keychainId("LL-0001_a"), "LL-0001_a");
  assert.equal(keychainId(["abc", "x"]), "abc");
  for (const bad of [undefined, null, "", "a b", "<script>", "x".repeat(65), "../etc"]) assert.equal(keychainId(bad as string), null);
});

test("withKeychain conserva k y no altera rutas sin llavero", () => {
  assert.equal(withKeychain("/experiencia", null), "/experiencia");
  assert.equal(withKeychain("/experiencia/uv", "K1"), "/experiencia/uv?k=K1");
  assert.equal(withKeychain("/experiencia/sakura?accion=resena", "K1"), "/experiencia/sakura?accion=resena&k=K1");
});

test("las cuatro experiencias apuntan a rutas /experiencia/* verificadas", () => {
  assert.deepEqual(EXPERIENCE_ITEMS.map(x => x.href),
    ["/experiencia/perfil", "/experiencia/sakura", "/experiencia/uv", "/experiencia/hipolito"]);
  assert.ok(EXPERIENCE_ITEMS.every(x => !x.pendingNote));
  assert.equal(EXPERIENCE_SHARE_URL, "https://www.smartnfc.cl/experiencia");
});

test("las demos no registran métricas, no envían datos ni mencionan Cermaq", () => {
  const files = ["app/experiencia/sakura/page.tsx", "app/experiencia/sakura/carta/page.tsx", "app/experiencia/uv/page.tsx",
    "app/experiencia/hipolito/page.tsx", "components/experience/HipolitoDemo.tsx", "content/experience/sakura.ts", "lib/soluciones/uv-demo.ts"];
  for (const f of files) {
    const s = read(f);
    assert.doesNotMatch(s, /fetch\(|\/api\/|sendBeacon|prisma\./, f);
    assert.doesNotMatch(s, /cermaq/i, f);
  }
  assert.match(read("components/experience/HipolitoDemo.tsx"), /simulate demo/);
});

test("PublicPetClient en modo demo no registra lecturas ni pide ubicación; sin demo, igual que antes", () => {
  const s = read("app/pet/[code]/PublicPetClient.tsx");
  assert.match(s, /demo = false/);
  assert.match(s, /if \(demo\) return;\n\s+if \(sent\.current/);
  assert.match(s, /if \(demo\) \{ setGeo\(\{ kind: "fallback"/);
  assert.match(s, /fetch\("\/api\/pet\/scan"/);
  assert.match(s, /const sim = simulate \|\| demo;/);
  assert.match(s, /Demostración SmartNFC Pet/);
  assert.match(s, /Simulación de laboratorio/); // sin demo se conserva el texto original
});

test("las rutas de demostración no se indexan", () => {
  for (const f of ["app/experiencia/page.tsx", "app/experiencia/perfil/page.tsx", "app/experiencia/sakura/page.tsx",
    "app/experiencia/sakura/carta/page.tsx", "app/experiencia/uv/page.tsx", "app/experiencia/hipolito/page.tsx"])
    assert.match(read(f), /robots: \{ index: false, follow: false \}/, f);
});
