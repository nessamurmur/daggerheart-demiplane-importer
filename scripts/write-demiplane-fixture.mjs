// Write the generated Demiplane-style fixture to a path. The PDF is not committed.
import { writeFileSync } from "node:fs";
import { demiplaneFixturePdf } from "../verify/fixtures.ts";

const dest = process.argv[2];
if (!dest) {
  console.error("usage: node scripts/write-demiplane-fixture.mjs <dest.pdf>");
  process.exit(2);
}
writeFileSync(dest, await demiplaneFixturePdf());
