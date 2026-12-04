import "./helpers/test-database";
// Verifica que la navegación comercial compartida no enlace a rutas inexistentes (Etapa 1).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SITE_ACCESS, SITE_LINES } from "../../content/site";

const pageExists = (href: string) => existsSync(join(process.cwd(), "app", href.split("#")[0].replace(/^\//, ""), "page.tsx"));

test("toda línea con live=true tiene su página publicada", () => {
  for (const l of SITE_LINES.filter(l => l.live)) assert.ok(pageExists(l.href), `Falta app${l.href}/page.tsx`);
});
test("las líneas sin página están marcadas live=false", () => {
  for (const l of SITE_LINES.filter(l => !pageExists(l.href))) assert.equal(l.live, false, `${l.id} enlazaría a una ruta inexistente`);
});
test("hay cinco líneas comerciales y los accesos existentes se preservan", () => {
  assert.deepEqual(SITE_LINES.map(l => l.id), ["personas", "mascotas", "locales", "empresas", "soluciones"]);
  for (const a of [SITE_ACCESS.login, SITE_ACCESS.activatePet, SITE_ACCESS.blog]) assert.ok(pageExists(a.href), a.href);
});
