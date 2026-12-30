# usage: python scan.py <path> [<path> ...]  -> table of pattern hits (counts + up to 3 files each). Never prints matched secret values.
import re, sys, os, collections
PAT = {
 "openai_sk_key (BLOCK)": re.compile(r"sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}"),
 "OPENAI_API_KEY=value (BLOCK)": re.compile(r"OPENAI_API_KEY\s*[=:]\s*['\"]?[A-Za-z0-9_-]{12,}"),
 "bearer_token (BLOCK)": re.compile(r"Bearer\s+[A-Za-z0-9._-]{20,}"),
 "github_token (BLOCK)": re.compile(r"gh[pousr]_[A-Za-z0-9]{30,}"),
 "google_api_key (BLOCK)": re.compile(r"AIza[0-9A-Za-z_-]{30,}"),
 "secret_assignment (BLOCK)": re.compile(r"(?i)(api[_-]?key|secret|token|password)\s*[=:]\s*['\"][A-Za-z0-9_\-]{16,}['\"]"),
 "pem_private_key (BLOCK)": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
 "windows_user_path (REPORT)": re.compile(r"(?i)(C:\\\\?Users\\\\?|C:/Users/|/c/Users/)"),
 "email_address (REPORT)": re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
}
SKIP = {'node_modules','.git','.next','runs'}
hits = collections.defaultdict(lambda: [0, []]); nfiles = 0
for root in sys.argv[1:]:
    files = [root] if os.path.isfile(root) else [os.path.join(d, f) for d, ds, fs in os.walk(root) if not SKIP & set(d.replace('\\','/').split('/')) for f in fs]
    for f in files:
        try: t = open(f, encoding="utf-8", errors="ignore").read()
        except Exception: continue
        nfiles += 1
        for name, p in PAT.items():
            n = len(p.findall(t))
            if n:
                hits[name][0] += n
                if len(hits[name][1]) < 3: hits[name][1].append(os.path.relpath(f, os.path.dirname(root.rstrip('/\\')) or '.'))
print(f"files scanned: {nfiles}")
for name in PAT:
    c, fs = hits[name] if name in hits else (0, [])
    print(f"{name:32s} {c:6d}  {', '.join(fs) if fs else '-'}")
sys.exit(1 if any('BLOCK' in n and v[0] for n, v in hits.items()) else 0)
