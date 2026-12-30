# usage: python scan.py [--history] [--self-test] [path ...]
# Never prints matched secret values; prints pattern counts, exit 1 on BLOCK hits.
import collections
import os
import re
import subprocess
import sys

PAT = {
    "openai_sk_key (BLOCK)": re.compile(r"sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}"),
    "OPENAI_API_KEY=value (BLOCK)": re.compile(r"OPENAI_API_KEY\s*[=:]\s*['\"]?[A-Za-z0-9_-]{12,}"),
    "aws_access_key_id (BLOCK)": re.compile(r"\b(?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16}\b"),
    "aws_secret_key (BLOCK)": re.compile(r"(?i)aws_(?:secret_access_key|session_token)\s*[=:]\s*['\"]?[A-Za-z0-9/+=]{30,}"),
    "stripe_key (BLOCK)": re.compile(r"\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b"),
    "stripe_webhook_secret (BLOCK)": re.compile(r"\bwhsec_[0-9A-Za-z]{16,}\b"),
    "slack_token (BLOCK)": re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{10,}\b"),
    "slack_webhook_url (BLOCK)": re.compile(r"https://hooks\.slack\.com/services/[A-Za-z0-9/_-]{20,}"),
    "openrouter_key (BLOCK)": re.compile(r"\bsk-or-(?:v1-)?[A-Za-z0-9_-]{20,}\b"),
    "groq_key (BLOCK)": re.compile(r"\bgsk_[A-Za-z0-9]{20,}\b"),
    "vercel_token (BLOCK)": re.compile(r"\b(?:vcp|vci|vca|vercel)_[A-Za-z0-9_-]{20,}\b"),
    "github_token (BLOCK)": re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})\b"),
    "google_api_key (BLOCK)": re.compile(r"AIza[0-9A-Za-z_-]{30,}"),
    "postgres_url_with_password (BLOCK)": re.compile(
        r"postgres(?:ql)?://[^\s:@/\"']+:[^\s@/\"']+@[^\s\"']+"
    ),
    "bearer_token (BLOCK)": re.compile(r"Bearer\s+[A-Za-z0-9._-]{20,}"),
    "secret_assignment (BLOCK)": re.compile(
        r"(?i)(?:api[_-]?key|secret|token|password)\s*[=:]\s*['\"][A-Za-z0-9_\-]{16,}['\"]"
    ),
    "unquoted_secret_assignment (BLOCK)": re.compile(
        r"(?im)^[ \t]*(?:export[ \t]+)?[A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)[ \t]*=[ \t]*([^\s'\"`\r\n]{4,})"
    ),
    "pem_private_key (BLOCK)": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "windows_user_path (REPORT)": re.compile(r"(?i)(C:\\\\?Users\\\\?|C:/Users/|/c/Users/)"),
    "email_address (REPORT)": re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
}


def is_skipped(rel_path):
    rel = rel_path.replace("\\", "/")
    while rel.startswith("./"):
        rel = rel[2:]
    return rel == ".team/runs" or rel.startswith(".team/runs/") or "/.team/runs/" in "/" + rel


def run_git(args):
    try:
        return subprocess.run(["git", *args], capture_output=True)
    except OSError:
        return None


def in_git_repo():
    result = run_git(["rev-parse", "--is-inside-work-tree"])
    return bool(result and result.returncode == 0 and result.stdout.strip() == b"true")


def git_root():
    result = run_git(["rev-parse", "--show-toplevel"])
    if result and result.returncode == 0:
        return os.path.abspath(result.stdout.decode("utf-8", "ignore").strip())
    return None


def read_text(path):
    try:
        with open(path, "rb") as handle:
            return handle.read().decode("utf-8", "ignore")
    except OSError:
        return None


def text_items(items):
    hits = collections.defaultdict(lambda: [0, []])
    count = 0
    for label, text in items:
        count += 1
        for name, pattern in PAT.items():
            matches = len(pattern.findall(text))
            if matches:
                hits[name][0] += matches
                if len(hits[name][1]) < 3 and label not in hits[name][1]:
                    hits[name][1].append(label)
    return hits, count


def repository_files(paths):
    root = git_root()
    if not root:
        return None
    root_norm = os.path.normcase(os.path.normpath(root))
    pathspecs = []
    for raw in paths:
        absolute = os.path.abspath(raw)
        try:
            common = os.path.commonpath([absolute, root])
        except ValueError:
            common = ""
        if os.path.normcase(os.path.normpath(common)) != root_norm:
            continue
        rel = os.path.relpath(absolute, root).replace("\\", "/")
        pathspecs.append(rel)
    if not pathspecs:
        return None
    result = run_git(
        ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", *pathspecs]
    )
    if not result or result.returncode != 0:
        return None
    files = []
    for raw_name in result.stdout.split(b"\0"):
        if not raw_name:
            continue
        rel = raw_name.decode("utf-8", "ignore")
        if is_skipped(rel):
            continue
        full = os.path.join(root, rel.replace("/", os.sep))
        if os.path.isfile(full):
            files.append((rel, full))
    return files


FALLBACK_SKIP_DIRS = {".git", "node_modules", ".next", "out", "coverage", "playwright-report", "test-results"}


def filesystem_files(paths):
    files = []
    for raw in paths:
        if os.path.isfile(raw):
            rel = os.path.relpath(raw, os.getcwd()).replace("\\", "/")
            if not is_skipped(rel):
                files.append((rel, raw))
            continue
        for directory, dirnames, filenames in os.walk(raw):
            dirnames[:] = sorted(name for name in dirnames if name not in FALLBACK_SKIP_DIRS)
            for filename in sorted(filenames):
                full = os.path.join(directory, filename)
                rel = os.path.relpath(full, os.getcwd()).replace("\\", "/")
                if not is_skipped(rel):
                    files.append((rel, full))
    return files


def print_report(hits, scanned_label, scanned_count):
    print(f"{scanned_label}: {scanned_count}")
    for name in PAT:
        count, files = hits[name] if name in hits else (0, [])
        print(f"{name:34s} {count:6d}  {', '.join(files) if files else '-'}")
    blocked = any("(BLOCK)" in name and values[0] for name, values in hits.items())
    return 1 if blocked else 0


def scan_files(paths):
    if not paths:
        paths = ["."]
    files = repository_files(paths)
    if files is None:
        files = filesystem_files(paths)
    items = []
    for rel, full in files:
        text = read_text(full)
        if text is not None:
            items.append((rel, text))
    hits, count = text_items(items)
    return print_report(hits, "files scanned", count)


def scan_history():
    if not in_git_repo():
        print("--history requires a git repository", file=sys.stderr)
        return 2
    result = run_git(
        [
            "log",
            "--all",
            "-p",
            "--unified=0",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            "--pretty=format:COMMIT:%H",
        ]
    )
    if not result or result.returncode != 0:
        print("git log failed", file=sys.stderr)
        return 2
    hits = collections.defaultdict(lambda: [0, []])
    commit = "unknown"
    current_path = "unknown"
    in_hunk = False
    added_lines = 0
    for raw_line in result.stdout.decode("utf-8", "ignore").splitlines():
        if raw_line.startswith("COMMIT:"):
            commit = raw_line[7:].strip()[:12]
            current_path = "unknown"
            in_hunk = False
            continue
        if raw_line.startswith("diff --git "):
            in_hunk = False
            continue
        if raw_line.startswith("+++ ") and not in_hunk:
            target = raw_line[4:].strip()
            current_path = target[2:] if target.startswith("b/") else target
            continue
        if raw_line.startswith("@@"):
            in_hunk = True
            continue
        if in_hunk and raw_line.startswith("+"):
            if is_skipped(current_path):
                continue
            added_lines += 1
            content = raw_line[1:]
            label = f"{commit}:{current_path}"
            for name, pattern in PAT.items():
                matches = len(pattern.findall(content))
                if matches:
                    hits[name][0] += matches
                    if len(hits[name][1]) < 3 and label not in hits[name][1]:
                        hits[name][1].append(label)
    return print_report(hits, "added lines scanned", added_lines)


def self_test():
    fake_aws_secret = "wJalrXUtnFEMI/" + "K7MDENG/" + "bPxRfiCYEXAMPLEKEY"
    cases = [
        ("openai_sk_key (BLOCK)", "value " + "sk" + "-proj-" + "A" * 40),
        ("aws_access_key_id (BLOCK)", "id " + "AK" + "IA" + "IOSFODNN7EXAMPLE"),
        ("aws_secret_key (BLOCK)", "aws_" + "secret_access_key=" + fake_aws_secret),
        ("stripe_key (BLOCK)", "key " + "sk" + "_live_" + "51AbCdEfGhIjKlMnOpQrStUvWxYz"),
        ("slack_token (BLOCK)", "tok " + "xox" + "b-" + "1234567890-abcdefghij"),
        (
            "slack_webhook_url (BLOCK)",
            "https://" + "hooks.slack.com/" + "services/" + "T00000000/B00000000/abcdefghijklmnopqrstuvwx",
        ),
        ("openrouter_key (BLOCK)", "key " + "sk" + "-or-" + "v1-" + "0123456789abcdef0123456789abcdef"),
        ("groq_key (BLOCK)", "key " + "g" + "sk_" + "abcdefghijklmnopqrstuvwxyz0123456789"),
        ("vercel_token (BLOCK)", "tok " + "vc" + "p_" + "abcdefghijklmnopqrstuvwxyz0123"),
        (
            "postgres_url_with_password (BLOCK)",
            "postgres" + "://" + "user" + ":" + "s3cretPass" + "@" + "db.example.test:5432/app",
        ),
        (
            "unquoted_secret_assignment (BLOCK)",
            "AWS_SECRET_ACCESS_KEY" + "=" + fake_aws_secret,
        ),
        ("unquoted_secret_assignment (BLOCK)", "LLM_API_KEY" + "=" + "abcdef1234567890"),
    ]
    failures = []
    for expected, sample in cases:
        matched = [name for name, pattern in PAT.items() if pattern.search(sample)]
        if expected not in matched:
            failures.append(f"missed {expected}")
    clean = "export const answer = 42;\nconst harmless = 'no secret here';\n"
    clean_hits = [name for name, pattern in PAT.items() if pattern.search(clean)]
    if clean_hits:
        failures.append("clean sample matched " + ", ".join(clean_hits))
    if not is_skipped(".team/runs/report.txt"):
        failures.append(".team/runs was not skipped")
    if is_skipped("runs/probe.txt") or is_skipped("sub/runs/probe.txt"):
        failures.append("a folder named runs was skipped")
    if failures:
        print("self-test: FAIL")
        for failure in failures:
            print(" - " + failure)
        return 1
    print(f"self-test: pass ({len(cases)} fake secret cases built at runtime)")
    return 0


def main(argv):
    if "--self-test" in argv:
        return self_test()
    history = "--history" in argv
    paths = [arg for arg in argv if not arg.startswith("--")]
    if history:
        return scan_history()
    return scan_files(paths)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
