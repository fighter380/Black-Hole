"""Inspect the editor buffer without running it or importing its dependencies."""
import sys

# Do not load the checker's own modules from the working directory.
sys.path[:] = [path for path in sys.path if path]
import ast
import importlib.util
import json


def inspect_source(source, folder):
    try:
        tree = ast.parse(source)
    except SyntaxError as error:
        return {"kind": type(error).__name__, "line": error.lineno,
                "column": error.offset, "message": error.msg}

    # Match the script's import path. Looking up just the top-level name avoids
    # importing a parent package when checking e.g. "from PIL.Image import ...".
    sys.path.insert(0, folder)
    standard = getattr(sys, "stdlib_module_names", sys.builtin_module_names)
    seen = set()
    for node in tree.body:
        if isinstance(node, ast.Import):
            modules = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and not node.level:
            modules = [node.module]
        else:
            # Leave optional or conditional imports to the actual run.
            continue
        for module in modules:
            name = module.partition(".")[0]
            if name in seen or name in standard:
                continue
            seen.add(name)
            if importlib.util.find_spec(name) is None:
                return {"kind": "ModuleNotFoundError", "line": node.lineno, "module": name}
    return None


print(json.dumps(inspect_source(sys.stdin.read(), sys.argv[1])))
