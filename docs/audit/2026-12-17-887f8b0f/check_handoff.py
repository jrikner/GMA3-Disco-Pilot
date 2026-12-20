"""Check the frozen scope and evidence ledger. Human verification is still required."""
import argparse
import csv
from collections import Counter
from pathlib import Path
import re
from urllib.parse import unquote

folder = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--done", action="store_true", help="also check evidence fields and completion status")
args = parser.parse_args()
errors = []


def check(ok, message):
    if not ok:
        errors.append(message)


def table(name):
    with (folder / name).open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    data = {row["ID"]: row for row in rows}
    check(len(data) == len(rows), f"{name} has duplicate IDs")
    check(all(None not in row and None not in row.values() for row in rows), f"Invalid CSV rows in {name}")
    return data


all_rows = table("FINDINGS.csv")
work = table("IMPLEMENTATION.csv")
approved = {k for k, v in all_rows.items() if v["Choice"].startswith("Selected")}
rejected = {k for k, v in all_rows.items() if v["Choice"].startswith("Rejected")}
deferred = {k for k, v in all_rows.items() if v["Choice"].startswith("Deferred")}
check(len(all_rows) == 114 and len(approved) == 106, "Scope count changed")
check(rejected == {"R02-01", "R02-02"}, "Rejected set changed")
check(deferred == {"R03-06", "R12-03", "R02-06", "R02-08", "R01-04", "R04-13"}, "Deferred set changed")
check(approved == set(work), f"Register differs from approved set by {approved ^ set(work)}")
topics = {f"D{n:02}" for n in range(1, 23)}
check({r["Decision"] for r in work.values()} == topics, "Incomplete topic coverage")
decisions = (folder / "DECISIONS.md").read_text()
answers = re.findall(r"^\| (D\d\d) \| .*?\| Selected \| (.*) \|$", decisions, re.M)
check(len(answers) == 22 and set(dict(answers)) == topics, "Check the decision table")
check("D01.1 B" in dict(answers).get("D01", ""), "Missing master BPM decision")
check("A + B + C" in dict(answers).get("D22", ""), "Missing delivery decision")
for key, row in work.items():
    record = all_rows.get(key, {})
    for field in ("Decision", "Research_IDs", "Priority", "Scope", "Acceptance", "Source"):
        origin = "Choice" if field == "Scope" else field
        check(row[field] and row[field] == record.get(origin), f"{key} differs in {field}")
for name in ("../IMPLEMENT-disco-pilot.md", "DECISIONS.md", "STATUS.md", "VERIFICATION.md", "REPORT.md"):
    path = folder / name
    for target in re.findall(r"\]\(([^)]+)\)", path.read_text()):
        rel = unquote(target.split("#", 1)[0])
        if rel and not rel.startswith(("https://", "http://", "mailto:")):
            check((path.parent / rel).exists(), f"Broken link in {name} to {rel}")
if args.done:
    fields = ("Worker", "Regression", "Change", "Candidate", "Pass_evidence", "Adverse_evidence", "V1", "V2", "Lead")
    for key, row in work.items():
        missing = [k for k in fields if row[k].strip().lower() in {"", "-", "pending", "todo", "tbd", "n/a"}]
        if row["Status"].strip().lower() != "verified" or missing:
            errors.append(f"{key} {row['Status']} missing {', '.join(missing)}")
    check((folder / "FIXES.md").is_file(), "Missing change log")
print(len(all_rows), "distinct findings,", len(work), "selected,", len(rejected), "rejected,", len(deferred), "deferred")
print(len(answers), "topics plus D01.1.", dict(Counter(r["Status"] for r in work.values())))
if errors:
    print(*errors[:6], sep="\n")
    raise SystemExit(f"{len(errors)} checks failed")
print("Register checks passed. This does not verify application behavior.")
