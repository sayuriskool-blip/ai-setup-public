"""Apply or check the shared AI setup. See README.md."""
import argparse, json, os, platform, plistlib, re, shutil, subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOME = Path.home()
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # the timer must not flash a window on Windows
UPDATES = ROOT / ".git/auto-update"  # how often in a row the update failed; its file time is the last run
TOO_MANY = 12  # failed updates in a row, about an hour


def computer():
    name = platform.node().lower()
    if sys.platform == "darwin":
        return "macbook"
    for known in ("snowball", "sayuriducktop"):
        if known in name:
            return known
    sys.exit(f"Unknown computer '{name}'. Add --computer NAME.")


def targets():
    found = [HOME / ".claude/CLAUDE.md", HOME / ".codex/AGENTS.md"]
    if (HOME / ".claude_local").is_dir():  # Claude Code set up for local models
        found.append(HOME / ".claude_local/CLAUDE.md")
    if (HOME / ".gemini/config").is_dir():  # Google Antigravity
        found.append(HOME / ".gemini/GEMINI.md")  # T3 Code passes this one on to Antigravity, not config/GEMINI.md
    if sys.platform == "win32" and (HOME / ".codex_university").is_dir():  # second Codex account; on a Mac T3 links it to .codex itself
        found.append(HOME / ".codex_university/AGENTS.md")
    return found


def read(path):
    try:
        return path.read_text(encoding="utf-8", errors="backslashreplace")  # a skill can hold a picture
    except FileNotFoundError:
        return None


# Codex still reads .codex/skills but calls it outdated. A skill in both of its folders shows up twice.
SKILL_FOLDERS = {"Claude": [".claude/skills"], "Codex": [".agents/skills", ".codex/skills"]}
if (HOME / ".gemini/config").is_dir():
    SKILL_FOLDERS["Antigravity"] = [".gemini/config/skills"]


def shared_skill_names():
    return sorted(d.name for d in (ROOT / "skills").iterdir() if d.is_dir())


def shared_skills():
    """Every (master file, installed file) pair, for each AI app."""
    for source in sorted((ROOT / "skills").rglob("*")):
        if source.is_file() and not source.name.startswith("."):  # the Mac adds .DS_Store files
            for folders in SKILL_FOLDERS.values():
                yield source, HOME / folders[0] / source.relative_to(ROOT / "skills")


def apply(text):
    if git("status", "--porcelain", "--", "shared.md", "computers", "skills").stdout.strip():
        sys.exit("Stopped, nothing written: the notes or skills have changes that are not committed. "
                 "The T3 Code chat \"Gatekeeper\" on snowball approves changes first.")
    if git("fetch", "-q").returncode or git("diff", "--quiet", "@{u}", "--", "setup.py", "shared.md", "computers", "skills").returncode:
        sys.exit("Stopped, nothing written: this copy is not the same as GitHub's, or GitHub can't be reached. "
                 "Run git pull (and push approved changes), then try again.")
    backup = HOME / "ai-setup-backups" / time.strftime("%Y%m%d-%H%M%S")
    for path in targets():
        old = read(path)
        if old == text and not path.is_symlink():
            print(f"same     {path}")
            continue
        if old is not None:
            backup.mkdir(parents=True, exist_ok=True)
            (backup / f"{path.parent.name}-{path.name}").write_bytes(old.encode("utf-8"))
        if path.is_symlink():  # replace the link, never the file it points to
            path.unlink()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
        print(f"written  {path}")
    misplaced = HOME / ".gemini/config/GEMINI.md"  # we wrote it here for a few minutes on 2026-12-29
    if (read(misplaced) or "").startswith("# Working with the owner"):
        misplaced.unlink()
        print(f"removed  {misplaced}")
    for source, installed in shared_skills():
        if read(installed) != read(source):
            if installed.exists():
                saved = backup / installed.relative_to(HOME)
                saved.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(installed, saved)
            installed.parent.mkdir(parents=True, exist_ok=True)
            installed.write_bytes(source.read_bytes())
            print(f"written  {installed}")
    if backup.exists():
        print(f"backup   {backup}")


def git(*args):
    return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True, creationflags=NO_WINDOW)


def update(name):
    """The timer runs this: get the newest version and apply it. After an hour of failures the notes say so."""
    os.environ.update(GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")  # nobody is there to answer a sign-in window
    git("pull", "-q", "--ff-only")
    done = subprocess.run([sys.executable, str(ROOT / "setup.py"), "apply", "--computer", name],  # setup.py itself may be new
                          capture_output=True, text=True, creationflags=NO_WINDOW)
    failed = int(read(UPDATES) or 0) + 1 if done.returncode else 0
    UPDATES.write_text(str(failed), encoding="utf-8")
    if failed >= TOO_MANY:
        reason = (done.stderr.strip().splitlines() or ["unknown"])[-1]
        heading = "\n# Tell the owner now\n"
        warning = (heading + "\nThese notes have not updated on this computer for over an hour. "
                   f"Start your reply with that. Reason: {reason}\n")
        for path in targets():  # keep the notes that are there: the ones in this copy may not be approved
            path.write_bytes(((read(path) or "").split(heading)[0] + warning).encode("utf-8"))
    return done.returncode


def timer():
    """Run update every 5 minutes while the owner is signed in, with the timer built into Windows or the Mac."""
    if sys.platform == "darwin":
        label = "com.local.ai-setup-update"
        plist = HOME / "Library/LaunchAgents" / f"{label}.plist"
        plist.write_bytes(plistlib.dumps({"Label": label, "ProgramArguments": [sys.executable, str(ROOT / "setup.py"), "update"],
                                          "StartInterval": 300, "RunAtLoad": True}))
        subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{label}"], capture_output=True)
        return subprocess.run(["launchctl", "bootstrap", f"gui/{os.getuid()}", str(plist)]).returncode
    python = Path(sys.executable).with_name("pythonw.exe")  # the Python that opens no window
    return subprocess.run(["powershell", "-NoProfile", "-Command", f"""$ErrorActionPreference = 'Stop'
        Register-ScheduledTask 'ai-setup update' -Force -Description 'Installs new shared AI notes and skills' `
        -Action (New-ScheduledTaskAction -Execute '{python}' -Argument '"{ROOT / 'setup.py'}" update') `
        -Trigger (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)) `
        -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 4)) | Out-Null"""]).returncode


def find_problems(text):
    problems = []
    for path in targets():
        old = read(path)
        if old is None:
            problems.append(f"missing notes file: {path}")
        elif old != text:
            problems.append(f"notes differ from the master copy: {path}")
    problems += [f"skill differs from the master copy: {i}" for s, i in shared_skills() if read(i) != read(s)]
    want = json.loads((ROOT / "expected.json").read_text(encoding="utf-8"))
    for tool in want["tools"]:
        if not (shutil.which(tool) or shutil.which(tool, path=str(HOME / ".local/bin")) or (tool == "python" and shutil.which("python3"))):
            problems.append(f"missing tool: {tool}")
    for agent, folders in SKILL_FOLDERS.items():
        found = [p for f in folders if (HOME / f).is_dir() for p in (HOME / f).iterdir() if not p.name.startswith(".")]
        have = {p.name for p in found}
        problems += [f"missing skill for {agent}: {s}" for s in sorted(set(want["skills"]) - have)]
        problems += [f"extra skill for {agent}: {s}" for s in sorted(have - set(want["skills"]) - set(want["ignore_skills"]))]
        problems += [f"skill is there twice for {agent}: {s}" for s in sorted(have) if [p.name for p in found].count(s) > 1]
        for skill in shared_skill_names():  # apply never deletes a single file
            folder = HOME / folders[0]
            problems += [f"leftover file in a skill: {f}" for f in sorted((folder / skill).rglob("*"))
                         if f.is_file() and not f.name.startswith(".") and not (ROOT / "skills" / f.relative_to(folder)).exists()]
    for theme in (ROOT / "t3-theme").glob("*.json"):  # apply does not install it
        if read(HOME / ".t3/userdata/themes" / theme.name) != read(theme):
            problems.append(f"T3 Code theme differs from the master copy: {theme.name}")
    if read(UPDATES) is None or time.time() - UPDATES.stat().st_mtime > 3600:
        problems.append("automatic updates are not running: run setup.py timer")
    elif int(read(UPDATES)) >= TOO_MANY:
        problems.append("automatic updates keep failing")
    if git("fetch", "-q").returncode:
        problems.append("could not reach GitHub, so this copy may be old")
    if git("status", "--porcelain").stdout.strip():
        problems.append("this copy has changes that are not saved to GitHub")
    no_reports = ("--", ".", ":(exclude)reports")  # new reports arrive every day and are not news
    if git("rev-list", "--count", "@{u}..HEAD", *no_reports).stdout.strip() not in ("", "0"):
        problems.append("this copy has commits that are not on GitHub")
    if git("rev-list", "--count", "HEAD..@{u}", *no_reports).stdout.strip() not in ("", "0"):
        problems.append("GitHub has newer notes: run git pull, then apply")
    return problems


def check(text):
    problems = find_problems(text)
    print("\n".join(f"- {p}" for p in problems) or "All good: matches the master copy.")
    return 1 if problems else 0


def refresh_path():
    """An app that is already open keeps an old PATH and would miss newly installed tools."""
    if sys.platform == "darwin":
        extra = "/opt/homebrew/bin:/usr/local/bin"
    else:
        import winreg
        parts = []
        for root, where in ((winreg.HKEY_CURRENT_USER, "Environment"),
                            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment")):
            try:
                with winreg.OpenKey(root, where) as entry:
                    parts.append(os.path.expandvars(winreg.QueryValueEx(entry, "Path")[0]))
            except OSError:
                pass
        extra = os.pathsep.join(parts)
    os.environ["PATH"] = extra + os.pathsep + os.environ.get("PATH", "")


TOOLS_WITH_VERSIONS = ["claude", "codex", "gh", "git", "node", "python", "uv", "ffmpeg", "yt-dlp", "ollama", "t3",
                       "ketch", "crw", "bob"]
MAJOR_ONLY = {"gh", "git", "node", "python"}  # small version steps here make no difference to the owner
PRIVATE = re.compile(r"key|token|secret|password|auth|email|account|path|home|url|id$", re.I)


def run(*command):
    exe = shutil.which(command[0]) or shutil.which(command[0], path=str(HOME / ".local/bin"))
    if not exe:
        return ""
    try:
        done = subprocess.run([exe, *command[1:]], capture_output=True, text=True, encoding="utf-8", errors="replace",
                              timeout=60, stdin=subprocess.DEVNULL)
        return done.stdout + done.stderr
    except (OSError, subprocess.TimeoutExpired):
        return ""


def version(text):
    found = re.search(r"\d+(?:\.\d+)+", text)
    return found.group(0) if found else None


def app_versions():
    apps = {}
    if sys.platform == "darwin":
        for name in ("Handy", "Claude"):
            info = Path(f"/Applications/{name}.app/Contents/Info.plist")
            apps[name] = plistlib.loads(info.read_bytes()).get("CFBundleShortVersionString") if info.exists() else None
        return apps
    import winreg
    apps["Handy"] = None
    where = r"Software\Microsoft\Windows\CurrentVersion\Uninstall"
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        with winreg.OpenKey(root, where) as folder:
            for i in range(winreg.QueryInfoKey(folder)[0]):
                with winreg.OpenKey(folder, winreg.EnumKey(folder, i)) as entry:
                    try:
                        if winreg.QueryValueEx(entry, "DisplayName")[0].lower().startswith("handy"):
                            apps["Handy"] = winreg.QueryValueEx(entry, "DisplayVersion")[0]
                    except OSError:
                        pass
    apps["Claude"] = version(run("powershell", "-NoProfile", "-Command", "(Get-AppxPackage *Claude*).Version"))
    return apps


def simple_settings(path):
    """Only on/off, number and short text settings; never anything that looks private."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {k: v for k, v in data.items()
            if not PRIVATE.search(k) and (isinstance(v, (bool, int, float)) or (isinstance(v, str) and len(v) < 40))}


def extras():
    """Only the names of added servers, plugins and hooks. Their contents can hold keys."""
    def load(file):
        try:
            return json.loads((HOME / file).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
    settings = load(".claude/settings.json")
    names = {"Claude MCP servers": load(".claude.json").get("mcpServers") or {},
             "Claude plugins": [k for k, on in (settings.get("enabledPlugins") or {}).items() if on],
             "Claude hooks": settings.get("hooks") or {},
             "Codex MCP servers": re.findall(r'^\[mcp_servers\."?([^".\]]+)"?\]', read(HOME / ".codex/config.toml") or "", re.M)}
    return {group: {name: "on" for name in found} for group, found in names.items()}


def codex_settings():
    top = (read(HOME / ".codex/config.toml") or "").split("\n[")[0]
    return dict(re.findall(r'^(model|model_reasoning_effort)\s*=\s*"([^"]*)"', top, re.M))


def handy_settings():
    base = HOME / "Library/Application Support" if sys.platform == "darwin" else Path(os.environ.get("APPDATA", HOME))
    try:
        data = json.loads((base / "com.pais.handy/settings_store.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    data = data.get("settings", data)
    provider = data.get("post_process_provider_id")
    return {"clean-up on": data.get("post_process_enabled"), "clean-up provider": provider,
            "clean-up model": (data.get("post_process_models") or {}).get(provider)}


def report(name, text):
    """Save this computer's versions and settings to GitHub, so compare can see all three."""
    git("pull", "-q", "--rebase")
    versions = {t: version(run(t, "-version" if t == "ffmpeg" else "--version")) for t in TOOLS_WITH_VERSIONS}
    versions.update(app_versions())
    data = {"time": int(time.time()), "problems": find_problems(text), "versions": versions,
            "Claude": simple_settings(HOME / ".claude/settings.json"), "Codex": codex_settings(),
            "T3 Code": simple_settings(HOME / ".t3/userdata/settings.json"), "Handy": handy_settings(),
            **extras()}
    path = ROOT / "reports" / f"{name}.json"
    path.parent.mkdir(exist_ok=True)
    path.write_bytes((json.dumps(data, indent=1, sort_keys=True) + "\n").encode("utf-8"))
    git("add", str(path))
    saved = git("commit", "-q", "-m", f"Report from {name}", "--", str(path))
    if saved.returncode:
        print("could not save the report:", saved.stderr.strip())
        return 1
    for _ in range(3):  # another computer may push at the same moment
        if git("push", "-q").returncode == 0:
            print("report saved to GitHub")
            return 0
        git("pull", "-q", "--rebase")
    print("could not save the report to GitHub")
    return 1


def compare():
    pull = git("pull", "-q", "--rebase")
    found = ["could not get the newest reports from GitHub"] if pull.returncode else []
    allowed = json.loads((ROOT / "expected.json").read_text(encoding="utf-8"))["allowed_differences"]
    names = ["snowball", "sayuriducktop", "macbook"]
    reports = {}
    for name in names:
        text = read(ROOT / "reports" / f"{name}.json")
        if text is None:
            found.append(f"{name}: no report yet")
            continue
        reports[name] = json.loads(text)
        hours = (time.time() - reports[name]["time"]) / 3600
        if hours > 1:  # reports are only made when the owner asks, so an older one is from an earlier check
            found.append(f"{name}: old report, made {int(hours)} hours ago. Its lines below may be out of date")
        found += [f"{name}: {p}" for p in reports[name]["problems"]]
    for group in ("versions", "Claude", "Codex", "T3 Code", "Handy", "Claude MCP servers", "Claude plugins",
                  "Claude hooks", "Codex MCP servers"):
        having = {n: r for n, r in reports.items() if group in r}  # a report from an older setup.py lacks some
        for key in sorted({k for r in having.values() for k in r[group]}):
            values = {n: r[group].get(key) for n, r in having.items()}
            parts = 1 if key in MAJOR_ONLY else 3 if key == "t3" else 2  # T3 Code only ever changes the third number
            seen = {json.dumps(v if group != "versions" or not v else v.split(".")[:parts]) for v in values.values()}
            if len(seen) > 1 and f"{group}: {key}" not in allowed:
                found.append(f"{group}: {key}: " + ", ".join(f"{n} = {'not set' if v is None else v}" for n, v in values.items()))
    found = [f for f in found if f not in allowed]
    print("\n".join(f"- {f}" for f in found) or "All good: the three computers match.")
    return 1 if found else 0


parser = argparse.ArgumentParser()
parser.add_argument("action", choices=["apply", "check", "report", "compare", "update", "timer"])
parser.add_argument("--computer", choices=["snowball", "sayuriducktop", "macbook"])
args = parser.parse_args()
refresh_path()
if args.action == "compare":
    sys.exit(compare())
if args.action == "timer":
    sys.exit(timer())
name = args.computer or computer()
notes = "\n".join((ROOT / f).read_text(encoding="utf-8") for f in ("shared.md", f"computers/{name}.md"))
print(f"computer: {name}")
sys.exit({"apply": lambda: apply(notes), "check": lambda: check(notes), "report": lambda: report(name, notes),
          "update": lambda: update(name)}[args.action]())
