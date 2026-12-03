import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

// Keep the deployable Code.gs self-contained without maintaining a second matcher.
export function roomIssueBundle() {
  const findings = ts.transpileModule(readFileSync("lib/issueFindings.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const presets = ts.transpileModule(readFileSync("lib/problemPresets.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const code = ts.transpileModule(readFileSync("lib/roomIssueMatching.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return `// BEGIN GENERATED ROOM ISSUE MATCHING — npm run build:apps-script\nvar ProblemPresets = (function () {\nvar exports = {};\n${presets}\nreturn exports;\n})();\nvar IssueFindings = (function () {\nvar exports = {};\n${findings}\nreturn exports;\n})();\nvar RoomIssueMatching = (function () {\nvar exports = {};\nfunction require(name) { if (name === "./problemPresets") return ProblemPresets; if (name === "./issueFindings") return IssueFindings; throw new Error("Unknown shared module: " + name); }\n${code}\nreturn exports;\n})();\n// END GENERATED ROOM ISSUE MATCHING\n`;
}
function workBundle() {
  const code = ts.transpileModule(readFileSync("lib/work.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return `// BEGIN GENERATED WORK EVENTS — npm run build:apps-script\nvar WorkLogic = (function () {\nvar exports = {};\n${code}\nreturn exports;\n})();\n// END GENERATED WORK EVENTS\n`;
}
const path = "google-apps-script/Code.gs";
const current = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const original = current.split("// BEGIN GENERATED ROOM ISSUE MATCHING")[0];
const inventory = ts.transpileModule(readFileSync("lib/inventory.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
}).outputText;
const inventoryBundle = `// BEGIN GENERATED INVENTORY — npm run build:apps-script\nvar InventoryLogic = (function () {\nvar exports = {};\n${inventory}\nreturn exports;\n})();\n// END GENERATED INVENTORY\n`;
const generated = (original + roomIssueBundle() + workBundle() + inventoryBundle).replace(/\r\n/g, "\n");
if (process.argv.includes("--check")) {
  if (current !== generated) throw new Error("Run npm run build:apps-script before committing.");
} else writeFileSync(path, generated);
