// 15/12: a migration 0026 foi pulada em produção porque a data dela no journal era anterior à da 0025.
// O drizzle só aplica migrations com data maior que a da última aplicada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("datas das migrations no journal só aumentam", () => {
  const { entries } = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  for (let i = 1; i < entries.length; i++) {
    assert.ok(entries[i].when > entries[i - 1].when, `${entries[i].tag} tem data menor ou igual à de ${entries[i - 1].tag}`);
  }
});
