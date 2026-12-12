const test = require("node:test");
const assert = require("node:assert/strict");
global.window = {};
require("../ui/studio/python-help.js");
const { runnable, traceback } = window.PythonHelp;

test("Markdown preserves the line numbers of each Python block", () => {
  const note = ["Intro", "```python", "x = 0", "```", "Texte", "```py", "print(2 / x)", "```"].join("\n");
  const lines = runnable(note, "md").split("\n");
  assert.equal(lines[2], "x = 0");
  assert.equal(lines[6], "print(2 / x)");
  assert.equal(lines[4], "");
  assert.equal(runnable("print(1)", "md"), "print(1)");
  assert.equal(runnable(note, "py"), note);
});

test("Windows paths match the deepest local frame, ignoring installed code", () => {
  const file = { path: "sub/utils.py", ext: "py" };
  const error = traceback([
    "Traceback (most recent call last):",
    '  File "C:\\Projet é\\main.py", line 7, in <module>',
    '  File "c:\\projet é\\sub\\utils.py", line 42, in helper',
    '  File "C:\\Python\\Lib\\json\\__init__.py", line 44, in loads',
    "TypeError: test",
  ].join("\r\n"), "\\\\?\\C:\\Projet é\\main.py", "C:\\Projet é", [file]);
  assert.equal(error.line, 42);
  assert.equal(error.file, file);
  assert.equal(error.kind, "TypeError");
  assert.equal(error.message, "test");
});

test("Syntax errors in a temporary script map to the open note", () => {
  const error = traceback('  File "/tmp/test.py", line 11\n  if x\n      ^\nSyntaxError: expected a colon\n',
    "/tmp/test.py", "/notes", []);
  assert.equal(error.line, 11);
  assert.equal(error.kind, "SyntaxError");
});

test("Only a final missing top-level import offers a package", () => {
  const error = end => traceback('  File "/lab/app.py", line 2\n' + end, "/lab/app.py", "/lab", []);
  assert.equal(error("ModuleNotFoundError: No module named 'PIL'").module, "PIL");
  assert.equal(error("ModuleNotFoundError: No module named 'PIL.bad'").module, undefined);
  assert.equal(error("ModuleNotFoundError: No module named 'PIL'\nTypeError: bad").module, undefined);
  assert.equal(error("ModuleNotFoundError: No module named 'x; quit'").module, undefined);
  assert.equal(traceback("some other output", "test.py", "/lab", []), null);
});

test("A path outside the project cannot redirect the editor", () => {
  const error = traceback('  File "/lab/main.py", line 3\n  File "/other/main.py", line 7\nValueError: x',
    "/lab/main.py", "/lab", [{ path: "main.py", ext: "py" }]);
  assert.equal(error.line, 3);
  assert.equal(error.file, undefined);
});
