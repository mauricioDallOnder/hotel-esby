import { strToU8, zipSync } from "fflate";

export function makeLinkedStayFixture(day: string, lastLabel = "Exemple 202 / 108 / 110") {
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const labels = [
    ["108", "Exemple -108-110-202"],
    ["110", "Exemple 202-110-108-"],
    ["202", lastLabel],
    ["203", "Exemple"],
    ["204", "Exemple 204-205"],
    ["205", "Exemples"],
  ];
  const cell = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
  const rows = labels.map(([number, guest], i) =>
    "<row>" + cell("A" + (i + 2), number) + cell("B" + (i + 2), guest) + "</row>");
  const header = cell("B1", day.split("-").reverse().join("/"));
  return zipSync({
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet xmlns="${ns}"><sheetData><row>${header}</row>${rows.join("")}</sheetData></worksheet>`),
    "xl/styles.xml": strToU8(`<styleSheet xmlns="${ns}"><fills><fill><patternFill patternType="none"/></fill></fills><cellXfs><xf fillId="0"/></cellXfs></styleSheet>`),
  });
}

// Synthetic room labels and a miniature Séjours calendar. Data cells within a
// merged stay are empty in the export except for the name on its first day.
export function makeSejoursFixture(headers = ["jeu 19/11", "ven 20/11", "sam 21/11", "dim 22/11"]) {
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const inline = (ref: string, s: string) => `<c r="${ref}" t="inlineStr"><is><t>${s}</t></is></c>`;
  const room = (n: number, label: string, cells: string) => `<row r="${n}">${inline("A"+n,label)}${cells}</row>`;
  const rows = [
    `<row r="1">${headers.map((h,i) => inline(String.fromCharCode(66+i)+"1",h)).join("")}</row>`,
    room(2, "101 - DBL - pmr", '<c r="B2" t="s"><v>0</v></c>'),
    room(4, "102 --- Double", inline("D4", "Séjour futur")),
    room(6, "103 --- Triple", '<c r="C6" s="1" t="inlineStr"><is><t>Peinture</t></is></c>'),
    room(8, "104", '<c r="C8" s="2"/>'),
  ];
  const merges = ["A2:A3","B2:D3","A4:A5","A6:A7","A8:A9","C8:C9"];
  const sheet = `<worksheet xmlns="${ns}"><sheetData>${rows.join("")}</sheetData><mergeCells>${merges.map(ref => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells></worksheet>`;
  const fills = ['<patternFill patternType="none"/>', '<patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill>',
    '<patternFill patternType="darkGrid"><fgColor rgb="FFFF0000"/></patternFill>'];
  return zipSync({
    "xl/worksheets/sheet1.xml":strToU8(sheet),
    "xl/sharedStrings.xml":strToU8(`<sst xmlns="${ns}"><si><r><t>Famille </t></r><r><t>Exemple -101</t></r></si></sst>`),
    "xl/styles.xml":strToU8(`<styleSheet xmlns="${ns}"><fills>${fills.map(f => "<fill>"+f+"</fill>").join("")}</fills><cellXfs>${fills.map((_,i) => `<xf fillId="${i}"/>`).join("")}</cellXfs></styleSheet>`),
  });
}
