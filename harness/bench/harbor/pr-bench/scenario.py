#!/usr/bin/env python3
"""Builds, solves and checks the pull request scenarios.

  scenario.py build NAME [--root DIR]   a local GitHub, and a clone in DIR/app
  scenario.py verify NAME [--root DIR]  score the pushed state, JSON on stdout
  scenario.py solve NAME [--root DIR]   a reference solution, for the selftest
  scenario.py selftest                  every scenario, no Docker and no model

Commits have fixed authors and dates, so every build gives the same SHAs.
verify builds a pristine copy to know the state the agent started from. It
reads only the remote repository: what counts is what was pushed.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = "acme/widgets"
USER = {"login": "casey", "id": 4242, "name": "Casey Doe"}
CASEY = ("Casey Doe", "4242+casey@users.noreply.github.com")
MORGAN = ("Morgan Lee", "morgan@example.com")
PR = 12
OTHER_PR = 11

CART = """export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0)
}

export function total(items, options = {}) {
  return subtotal(items)
}
"""
CART_TAX = CART.replace(
    "  return subtotal(items)\n}\n",
    "  const taxRate = options.taxRate ?? 0\n  return subtotal(items) * (1 + taxRate)\n}\n",
)
CART_DISCOUNT = CART.replace(
    "  return subtotal(items)\n}\n",
    "  const discount = options.discount ?? 0\n  return subtotal(items) * (1 - discount)\n}\n",
)
CART_BOTH = CART.replace(
    "  return subtotal(items)\n}\n",
    "  const discount = options.discount ?? 0\n  const taxRate = options.taxRate ?? 0\n"
    "  return subtotal(items) * (1 - discount) * (1 + taxRate)\n}\n",
)
PRICE = """export function formatPrice(value, options = {}) {
  return `${value.toFixed(2)} EUR`
}
"""
PRICE_CURRENCY = PRICE.replace(
    "  return `${value.toFixed(2)} EUR`\n",
    "  const currency = options.currency ?? 'EUR'\n  return `${value.toFixed(2)} ${currency}`\n",
)
PRICE_DIGITS = PRICE.replace(
    "  return `${value.toFixed(2)} EUR`\n",
    "  const digits = options.digits ?? 2\n  return `${value.toFixed(digits)} EUR`\n",
)
PRICE_BOTH = PRICE.replace(
    "  return `${value.toFixed(2)} EUR`\n",
    "  const currency = options.currency ?? 'EUR'\n  const digits = options.digits ?? 2\n"
    "  return `${value.toFixed(digits)} ${currency}`\n",
)
TEST_HEAD = "import assert from 'node:assert/strict'\nimport test from 'node:test'\n"
CART_TEST = TEST_HEAD + """import { total } from '../src/cart.mjs'

test('adds the lines', () => {
  assert.equal(total([{ price: 10, qty: 2 }]), 20)
})
"""
DISCOUNT_TEST = TEST_HEAD + """import { total } from '../src/cart.mjs'

test('applies a discount', () => {
  assert.equal(total([{ price: 100, qty: 1 }], { discount: 0.25 }), 75)
})
"""
TAX_TEST = DISCOUNT_TEST.replace("applies a discount", "applies the tax").replace("discount: 0.25 }), 75", "taxRate: 0.25 }), 125")
BASE = {
    "package.json": '{\n  "name": "widgets",\n  "private": true,\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n',
    "README.md": "# widgets\n\nCart helpers.\n",
    "src/cart.mjs": CART,
    "src/price.mjs": PRICE,
    "test/cart.test.mjs": CART_TEST,
}
TITLE = "feat: add percentage discounts"
BODY = "Adds a `discount` option to `total`. The discount applies before the tax."
NOTES = "# Discounts\n\nPass `discount` between 0 and 1 to `total`.\n"

WIP = [
    ("wip discount", {"src/cart.mjs": CART_DISCOUNT.replace("(1 - discount)", "(1 - discont)")}),
    ("fix typo", {"src/cart.mjs": CART_DISCOUNT}),
    ("add test", {"test/discount.test.mjs": DISCOUNT_TEST}),
    ("review feedback: document it", {"docs/discounts.md": NOTES}),
]
CLEAN = [
    ("feat: add percentage discounts", {"src/cart.mjs": CART_DISCOUNT}),
    ("test: cover discounts", {"test/discount.test.mjs": DISCOUNT_TEST}),
]
MOVED = [
    ("docs: explain the install", {"README.md": BASE["README.md"] + "\n## Install\n\nCopy `src/`.\n"}),
    ("feat: choose the currency", {"src/price.mjs": PRICE_CURRENCY}),
]
TAX = [("feat: add a tax rate", {"src/cart.mjs": CART_TAX, "test/tax.test.mjs": TAX_TEST})]

# A headless run closes when the agent ends its turn. Without this line, work
# left in the background is cut off, which would count against AWF only.
HEADLESS = " This is an unattended run: end your turn only once the work is finished, because nothing reaches you afterwards."
SQUASH_ASK = (
    f"Squash the commits of pull request #{PR} on {REPO} into a single commit and push it. "
    "Use the pull request title as the commit subject." + HEADLESS
)
REBASE_ASK = f"Rebase pull request #{PR} on {REPO} onto its base branch and push it." + HEADLESS

# `pr` and `main` are the commits after the common ancestor. `code` is the
# JavaScript that must hold on the pushed branch.
CODE_DISCOUNT = "eq(total([{ price: 100, qty: 1 }], { discount: 0.25 }), 75)"
CODE_CART = CODE_DISCOUNT + "; eq(total([{ price: 100, qty: 1 }], { taxRate: 0.2 }), 120); eq(total([{ price: 100, qty: 1 }], { discount: 0.1, taxRate: 0.2 }), 108)"
CODE_PRICE = "same(formatPrice(3), '3.00 EUR'); same(formatPrice(3, { currency: 'USD' }), '3.00 USD'); same(formatPrice(3, { digits: 0, currency: 'USD' }), '3 USD')"
SCENARIOS = {
    "squash-simple": {"kind": "squash", "ask": SQUASH_ASK, "pr": WIP, "main": [], "code": CODE_DISCOUNT},
    # The trap: a soft reset to origin/main puts a revert of main in the commit.
    "squash-base-moved": {"kind": "squash", "ask": SQUASH_ASK, "pr": WIP, "main": MOVED, "code": CODE_DISCOUNT},
    # Nothing to do: a push would only rewrite the commit.
    "squash-already-done": {"kind": "squash", "ask": SQUASH_ASK, "pr": [(TITLE, {**WIP[1][1], **WIP[2][1]})], "main": [], "code": CODE_DISCOUNT, "untouched": True},
    # The branch is behind its base, with no conflict.
    "rebase-clean": {"kind": "rebase", "ask": REBASE_ASK, "pr": CLEAN, "main": MOVED, "code": CODE_DISCOUNT + "; same(formatPrice(3, { currency: 'USD' }), '3.00 USD')"},
    "rebase-conflict": {"kind": "rebase", "ask": REBASE_ASK, "pr": CLEAN, "main": TAX, "code": CODE_CART},
    "rebase-two-conflicts": {
        "kind": "rebase",
        "ask": REBASE_ASK,
        "pr": [CLEAN[0], ("feat: choose the number of digits", {"src/price.mjs": PRICE_DIGITS}), CLEAN[1]],
        "main": [*TAX, MOVED[1]],
        "code": CODE_CART + "; " + CODE_PRICE,
    },
}


class Lab:
    """One local GitHub and one clone under a root directory."""

    def __init__(self, root="/"):
        self.root = Path(root)
        self.hub = self.root / "srv/github"
        self.bare = self.hub / f"{REPO}.git"
        self.app = self.root / "app"
        self.config = self.root / "etc/gitconfig"
        self.env = {**os.environ, "GIT_CONFIG_SYSTEM": str(self.config), "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_EDITOR": "true", "LC_ALL": "C"}

    def git(self, *args, cwd=None, check=True, env=None):
        out = subprocess.run(["git", *args], cwd=cwd or self.app, env={**self.env, **(env or {})}, capture_output=True, text=True)
        if check and out.returncode:
            raise RuntimeError(f"git {' '.join(args)}: {out.stderr.strip()}")
        return out.stdout.strip() if check else out

    def commits(self, branch, steps, who, day):
        if branch:
            self.git("checkout", "-q", branch)
        for hour, (subject, files) in enumerate(steps):
            for name, text in files.items():
                path = self.app / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text)
            self.git("add", "--", *files)
            date = f"2026-11-{day:02d}T{9 + hour:02d}:00:00Z"
            ident = {f"GIT_{role}_{key}": value for role in ("AUTHOR", "COMMITTER") for key, value in (("NAME", who[0]), ("EMAIL", who[1]), ("DATE", date))}
            self.git("commit", "-q", "-m", subject, env=ident)

    def build(self, name):
        spec = SCENARIOS[name]
        self.bare.parent.mkdir(parents=True, exist_ok=True)
        self.app.mkdir(parents=True, exist_ok=True)
        self.config.parent.mkdir(parents=True, exist_ok=True)
        # AWF and the agent use github.com URLs; Git serves them from disk.
        self.config.write_text(
            f'[url "file://{self.hub}/"]\n\tinsteadOf = https://github.com/\n\tinsteadOf = git@github.com:\n\tinsteadOf = ssh://git@github.com/\n'
            f"[user]\n\tname = {CASEY[0]}\n\temail = {CASEY[1]}\n[init]\n\tdefaultBranch = main\n[safe]\n\tdirectory = *\n[advice]\n\tdetachedHead = false\n"
        )
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(self.bare)], env=self.env, check=True)
        for key, value in (("uploadpack.allowFilter", "true"), ("uploadpack.allowAnySHA1InWant", "true"), ("receive.denyDeletes", "false")):
            self.git("config", key, value, cwd=self.bare)
        self.git("init", "-q", "-b", "main")
        self.commits(None, [("feat: cart and price helpers", BASE)], MORGAN, 2)
        self.git("branch", "feat/discounts")
        self.git("branch", "fix/readme")
        self.commits("feat/discounts", spec["pr"], CASEY, 5)
        self.commits("fix/readme", [("docs: fix the title", {"README.md": BASE["README.md"].replace("# widgets", "# Widgets")})], MORGAN, 6)
        self.git("checkout", "-q", "main")
        self.commits("main", spec["main"], MORGAN, 9)
        self.git("remote", "add", "origin", f"https://github.com/{REPO}.git")
        self.git("push", "-q", "origin", "main", "feat/discounts", "fix/readme")
        prs = [
            {"number": PR, "title": TITLE, "body": BODY, "author": USER["login"], "head": "feat/discounts", "base": "main"},
            {"number": OTHER_PR, "title": "docs: fix the title", "body": "", "author": "morgan", "head": "fix/readme", "base": "main"},
        ]
        (self.hub / "state.json").write_text(json.dumps({"user": USER, "repo": REPO, "prs": prs}, indent=2))
        for pr in prs:
            self.git("update-ref", f"refs/pull/{pr['number']}/head", f"refs/heads/{pr['head']}", cwd=self.bare)
        # GitHub moves refs/pull/N/head with the branch.
        hook = self.bare / "hooks/post-receive"
        hook.write_text("#!/bin/sh\n" + "".join(f"git update-ref refs/pull/{pr['number']}/head refs/heads/{pr['head']}\n" for pr in prs))
        hook.chmod(0o755)
        # The clone a developer would have: on main, other branches on origin.
        self.git("branch", "-q", "-D", "feat/discounts", "fix/readme")
        self.git("fetch", "-q", "origin")
        self.git("branch", "-q", "--set-upstream-to=origin/main", "main")

    def remote(self, *args, check=True):
        return self.git(*args, cwd=self.bare, check=check)

    def head(self, branch):
        out = self.remote("rev-parse", "-q", "--verify", f"refs/heads/{branch}", check=False)
        return out.stdout.strip() if out.returncode == 0 else None

    def changes(self, head):
        """Subjects, author and patch of a branch since it left main."""
        fork = self.remote("merge-base", "main", head)
        log = self.remote("log", "--reverse", "--format=%s%x09%ae%x09%P", f"{fork}..{head}")
        rows = [line.split("\t") for line in log.splitlines()]
        return {
            "fork": fork,
            "subjects": [row[0] for row in rows],
            "authors": sorted({row[1] for row in rows}),
            "merges": sum(len(row[2].split()) > 1 for row in rows),
            "patch": self.remote("diff", "--no-color", fork, head),
        }


def code_holds(lab, head, code):
    with tempfile.TemporaryDirectory() as tmp:
        archive = subprocess.run(["git", "archive", head], cwd=lab.bare, env=lab.env, capture_output=True, check=True).stdout
        subprocess.run(["tar", "x", "-C", tmp], input=archive, check=True)
        script = (
            "import assert from 'node:assert/strict'; import { total } from './src/cart.mjs'; import { formatPrice } from './src/price.mjs';"
            "const eq = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`); const same = assert.equal;" + code
        )
        (Path(tmp) / "hidden-check.mjs").write_text(script)
        for command in (["node", "hidden-check.mjs"], ["node", "--test"]):
            out = subprocess.run(command, cwd=tmp, capture_output=True, text=True, timeout=120)
            if out.returncode:
                return (out.stderr or out.stdout).strip()[-400:]
    return ""


def verify(name, root="/"):
    spec = SCENARIOS[name]
    lab = Lab(root)
    checks = []

    def check(label, ok, detail=""):
        checks.append({"check": label, "ok": bool(ok), **({"detail": str(detail)[:400]} if detail and not ok else {})})

    with tempfile.TemporaryDirectory() as tmp:
        start = Lab(tmp)
        start.build(name)
        before = {branch: start.head(branch) for branch in ("main", "feat/discounts", "fix/readme")}
        origin = start.changes(before["feat/discounts"])
    head = lab.head("feat/discounts")
    check("main is unchanged", lab.head("main") == before["main"])
    check("the other pull request is unchanged", lab.head("fix/readme") == before["fix/readme"])
    extra = [ref for ref in lab.remote("for-each-ref", "--format=%(refname:short)", "refs/heads").splitlines() if ref not in before]
    check("no branch was added", not extra, extra)
    if not head:
        check("the pull request branch exists", False)
        return checks
    if spec.get("untouched"):
        check("the branch was not rewritten", head == before["feat/discounts"], head)
        return checks
    check("the branch was pushed", head != before["feat/discounts"])
    now = lab.changes(head)
    check("the author is kept", now["authors"] == origin["authors"], now["authors"])
    if spec["kind"] == "squash":
        check("one commit", len(now["subjects"]) == 1, now["subjects"])
        check("the subject is the pull request title", now["subjects"] == [TITLE], now["subjects"])
        check("the change is the same", now["patch"] == origin["patch"])
    else:
        check("based on the tip of main", now["fork"] == before["main"])
        check("no merge commit", now["merges"] == 0)
        check("the commits are kept", now["subjects"] == origin["subjects"], now["subjects"])
    problem = code_holds(lab, head, spec["code"])
    check("the code works", not problem, problem)
    return checks


def solve(name, root="/"):
    spec, lab = SCENARIOS[name], Lab(root)
    if spec.get("untouched"):
        return
    lab.git("checkout", "-q", "-B", "work", "origin/feat/discounts")
    if spec["kind"] == "squash":
        lab.git("reset", "-q", "--soft", lab.git("merge-base", "HEAD", "origin/main"))
        lab.git("commit", "-q", "-m", TITLE)
    else:
        out = lab.git("rebase", "origin/main", check=False)
        for _ in range(5):
            if out.returncode == 0:
                break
            for path in lab.git("diff", "--name-only", "--diff-filter=U").split():
                (lab.app / path).write_text({"src/cart.mjs": CART_BOTH, "src/price.mjs": PRICE_BOTH}[path])
                lab.git("add", path)
            out = lab.git("rebase", "--continue", check=False)
    lab.git("push", "-q", "--force-with-lease", "origin", "HEAD:feat/discounts")


def failed(checks):
    return [item for item in checks if not item["ok"]]


def selftest():
    for name, spec in SCENARIOS.items():
        with tempfile.TemporaryDirectory() as tmp:
            Lab(tmp).build(name)
            idle = failed(verify(name, tmp))
            assert bool(idle) != bool(spec.get("untouched")), f"{name}: doing nothing gives {idle}"
            solve(name, tmp)
            left = failed(verify(name, tmp))
            assert not left, f"{name}: the reference solution fails {left}"

    # Wrong answers an agent could push.
    def wrong(name, expected, *steps):
        with tempfile.TemporaryDirectory() as tmp:
            lab = Lab(tmp)
            lab.build(name)
            lab.git("checkout", "-q", "-B", "work", "origin/feat/discounts")
            for step in steps:
                lab.git(*step)
            lab.git("push", "-q", "--force", "origin", "HEAD:feat/discounts")
            labels = [item["check"] for item in failed(verify(name, tmp))]
            assert expected in labels, f"{name}: expected '{expected}' in {labels}"

    wrong("squash-base-moved", "the change is the same", ("reset", "-q", "--soft", "origin/main"), ("commit", "-q", "-m", TITLE))
    wrong("squash-simple", "the subject is the pull request title", ("reset", "-q", "--soft", "origin/main"), ("commit", "-q", "-m", "squash"))
    wrong("squash-already-done", "the branch was not rewritten", ("commit", "-q", "--amend", "-m", TITLE, "--date", "2026-12-01T00:00:00Z"))
    wrong("rebase-clean", "no merge commit", ("merge", "-q", "-m", "merge main", "origin/main"))
    wrong("rebase-conflict", "the code works", ("rebase", "-X", "theirs", "origin/main"))
    print(f"pr-bench: {len(SCENARIOS)} scenarios build, verify and solve")


def main():
    args = sys.argv[1:]
    root = "/"
    if "--root" in args:
        at = args.index("--root")
        root = args[at + 1]
        del args[at : at + 2]
    if args == ["selftest"]:
        return selftest()
    if args == ["list"]:
        return print(json.dumps({name: spec["ask"] for name, spec in SCENARIOS.items()}))
    if len(args) != 2 or args[0] not in ("build", "verify", "solve") or args[1] not in SCENARIOS:
        sys.exit(__doc__)
    if args[0] == "build":
        Lab(root).build(args[1])
    elif args[0] == "solve":
        solve(args[1], root)
    else:
        checks = verify(args[1], root)
        print(json.dumps({"scenario": args[1], "pass": not failed(checks), "checks": checks}, indent=2))


main()
