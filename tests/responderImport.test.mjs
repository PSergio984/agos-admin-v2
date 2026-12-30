import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Use Vite's installed transformer dependency; no additional test framework.
const require = createRequire(import.meta.url);
const { buildSync } = createRequire(require.resolve("vite"))("esbuild");
const bundled = buildSync({
    entryPoints: [fileURLToPath(new URL(
        "../src/pages/Responders/components/ResponderList/components/AddResponderForm/fileImportUtils.ts",
        import.meta.url,
    ))],
    bundle: true, write: false, format: "esm", platform: "browser",
});
const { readExcelRows, parseRowToResponder } = await import(
    `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

// The form reads uploads with FileReader.readAsBinaryString, which yields a latin1 string.
const fixture = (name) =>
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString("latin1");

// Both workbooks also hold a second sheet and a blank row; neither may show up here.
const expectedRows = [
    { "First Name": "Ana", "Last Name": "Cruz", "Phone Number": "09171234567", Joined: 46037, Notes: "" },
    { "First Name": "Ben", "Last Name": "", "Phone Number": 9181234567, Joined: "", Notes: "x" },
    { "First Name": "Carl", "Last Name": "Diaz", "Phone Number": "+639191234567", Joined: "", Notes: "" },
];

for (const name of ["responders.xlsx", "responders.xls"]) {
    test(`${name}: first sheet only, blanks as "", numbers raw, dates as serials, leading zeros kept`, () => {
        assert.deepEqual(readExcelRows(fixture(name)), expectedRows);
    });

    test(`${name}: rows become responder entries`, () => {
        assert.deepEqual(readExcelRows(fixture(name)).map(parseRowToResponder), [
            { firstName: "Ana", lastName: "Cruz", phoneNumber: "9171234567", normalizedPhoneNumber: "+639171234567" },
            { firstName: "Ben", lastName: "", phoneNumber: "9181234567", normalizedPhoneNumber: "+639181234567" },
            { firstName: "Carl", lastName: "Diaz", phoneNumber: "9191234567", normalizedPhoneNumber: "+639191234567" },
        ]);
    });
}

test("empty input gives no rows", () => {
    assert.deepEqual(readExcelRows(fixture("empty-sheet.xlsx")), []);
    assert.deepEqual(readExcelRows(""), []);
});

test("text that is not a spreadsheet gives no rows", () => {
    assert.deepEqual(readExcelRows("not a spreadsheet"), []);
});

test("a truncated workbook throws", () => {
    assert.throws(() => readExcelRows(fixture("truncated.xlsx")), /Bad compressed size/);
});
