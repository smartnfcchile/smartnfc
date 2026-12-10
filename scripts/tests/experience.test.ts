import "./helpers/test-database";
// SmartNFC Experience (E2, E3.1): rutas individuales, navegación, llavero y ausencia de efectos reales. Sin base de datos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { INITIAL_KEYCHAIN_CODES, experienceHome, keychainId, withKeychain } from "../../lib/experience/navigation";
import { EXPERIENCE_ITEMS, EXPERIENCE_SHARE_URL } from "../../content/experience";

const read = (p: string) => readFileSync(p, "utf8");

test("keychainId acepta solo códigos numéricos de 3 o 4 dígitos", () => {
  for (const ok of ["001", "009", "010", "060", "061", "099", "100", "999", "1000", "9999"]) assert.equal(keychainId(ok), ok);
  assert.equal(keychainId(["007", "x"]), "007");
  for (const bad of [undefined, null, "", "1", "12", "12345", "01a", "abc", "perfil", "sakura", "uv", "hipolito",
    "LL-001", "../001", "001 ", "<script>", "-01", "0999", "0001", "000", "0000", "00", "10000"]) assert.equal(keychainId(bad as string), null, String(bad));
});

test("los códigos individuales nunca colisionan con las rutas estáticas de experiencias", () => {
  for (const seg of ["perfil", "sakura", "uv", "hipolito"]) assert.equal(keychainId(seg), null);
});

test("lote inicial 001–060 pregenerado, permanente y sin duplicados", () => {
  assert.equal(INITIAL_KEYCHAIN_CODES.length, 60);
  assert.equal(INITIAL_KEYCHAIN_CODES[0], "001");
  assert.equal(INITIAL_KEYCHAIN_CODES[59], "060");
  assert.equal(new Set(INITIAL_KEYCHAIN_CODES).size, 60);
  assert.ok(INITIAL_KEYCHAIN_CODES.every(c => keychainId(c) === c));
});

test("navegación: landing individual, retorno y conservación del identificador", () => {
  assert.equal(experienceHome(null), "/experiencia");
  assert.equal(experienceHome("001"), "/experiencia/001");
  assert.equal(withKeychain("/experiencia", null), "/experiencia");
  assert.equal(withKeychain("/experiencia/uv", "001"), "/experiencia/uv?k=001");
  assert.equal(withKeychain("/experiencia/sakura?accion=resena", "001"), "/experiencia/sakura?accion=resena&k=001");
  assert.match(read("components/experience/BackToExperience.tsx"), /href=\{experienceHome\(k\)\}/);
});

test("ruta [code]: misma landing, canonical general, sin base de datos y formato inválido a la landing general", () => {
  const s = read("app/experiencia/[code]/page.tsx");
  assert.match(s, /<ExperienceLanding k=\{k\} \/>/);
  assert.match(s, /canonical: EXPERIENCE_HOME/);
  assert.match(s, /if \(!k\) redirect\(EXPERIENCE_HOME\)/);
  assert.match(s, /generateStaticParams/);
  assert.match(s, /dynamicParams = true/);
  assert.doesNotMatch(s, /prisma|fetch\(|company|industry|contactName/i);
  const landing = read("components/experience/ExperienceLanding.tsx");
  assert.doesNotMatch(landing, /prisma|fetch\(/);
  assert.match(landing, /withKeychain\(x\.href, k\)/);
  assert.match(read("app/experiencia/page.tsx"), /<ExperienceLanding k=\{null\} \/>/);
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
  for (const f of ["app/experiencia/page.tsx", "app/experiencia/[code]/page.tsx", "app/experiencia/perfil/page.tsx", "app/experiencia/sakura/page.tsx",
    "app/experiencia/sakura/carta/page.tsx", "app/experiencia/uv/page.tsx", "app/experiencia/hipolito/page.tsx"])
    assert.match(read(f), /robots: \{ index: false, follow: false \}/, f);
});
