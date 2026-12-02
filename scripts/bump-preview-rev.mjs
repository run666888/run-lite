import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.ARCA_RELEASE === "1") process.exit(0);

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "preview-rev.json");
let rev = 0;
try {
  rev = Number(JSON.parse(fs.readFileSync(file, "utf8")).rev) || 0;
} catch {
  rev = 0;
}
rev += 1;
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${JSON.stringify({ rev }, null, 2)}\n`);
console.log(`preview rev ${rev}`);
