//! Run the system `git` binary (never a shell) and parse machine-readable output.
//! All functions take the repo's working-tree path. Pure parsers are unit-tested.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{LazyLock, Mutex, OnceLock};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    pub name: String,
    pub is_current: bool,
    pub is_remote: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub last_commit_time: i64,
    pub last_commit_subject: String,
}

/// A commit-list row. Deliberately no author: the list never shows it, and on a
/// deep window it was ~20% of every log payload. `CommitDetail` carries it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub hash: String,
    pub parents: Vec<String>,
    pub subject: String,
    pub timestamp: i64,
    pub refs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    #[serde(flatten)]
    pub commit: CommitInfo,
    pub author_name: String,
    pub author_email: String,
    pub body: String,
    pub files: Vec<FileChange>,
}

/// Working-tree status split into index (staged) and worktree (unstaged) changes.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkingStatus {
    pub staged: Vec<FileChange>,
    pub unstaged: Vec<FileChange>,
}

/// One entry from `git worktree list`. `branch` is None for a detached HEAD (or a
/// bare main worktree). `ahead`/`behind` are intentionally absent — the frontend
/// joins them from the branch list by branch name (no extra git cost).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    pub branch: Option<String>,
    pub head: String, // full SHA; frontend shortens for detached display
    pub is_main: bool,
    pub dirty: bool,
    pub locked: bool,
    pub prunable: bool,
}

/// One file in a comparison. `additions`/`deletions` are None for binary files.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub status: String,
    pub path: String,
    pub additions: Option<u32>,
    pub deletions: Option<u32>,
}

/// `head` measured against `base`, the way a pull request shows it: commits only
/// on head (`ahead`), commits only on base (`behind`), and the files head changed
/// since the merge base (`base...head`). Commit lists stop at COMPARE_MAX_COMMITS;
/// the totals are exact.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub ahead: Vec<CommitInfo>,
    pub behind: Vec<CommitInfo>,
    pub ahead_total: u32,
    pub behind_total: u32,
    pub files: Vec<FileStat>,
}

/// Run git in `repo` with locks disabled and terminal prompts suppressed.
/// Returns (stdout, stderr) on success, trimmed stderr as the error otherwise.
/// LC_ALL=C pins output to English — callers match message text ("Already up
/// to date", "not fully merged"), which must not vary with the system locale.
/// core.quotepath=false stops git C-quoting non-ASCII paths ("caf\303\251.txt"),
/// which would otherwise be fed back to git as a pathspec and match nothing.
/// `allow_one` also accepts exit status 1 (used by `git diff --no-index`,
/// which signals "differences found" — not an error — with code 1).
fn git_full(repo: &str, args: &[&str], allow_one: bool) -> Result<(String, String), String> {
    let out = git_cmd(repo, args)
        .output()
        .map_err(|e| format!("failed to run git: {e}"))?;
    finish(out.status, &out.stdout, &out.stderr, allow_one)
}

fn git_cmd<S: AsRef<std::ffi::OsStr>>(repo: &str, args: &[S]) -> Command {
    let mut cmd = Command::new(git_bin());
    cmd.arg("-C")
        .arg(repo)
        .arg("--no-optional-locks")
        .args(["-c", "core.quotepath=false"]) // must precede the subcommand
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");
    cmd
}

fn finish(
    status: std::process::ExitStatus,
    stdout: &[u8],
    stderr: &[u8],
    allow_one: bool,
) -> Result<(String, String), String> {
    if status.success() || (allow_one && status.code() == Some(1)) {
        Ok((
            String::from_utf8_lossy(stdout).into_owned(),
            String::from_utf8_lossy(stderr).into_owned(),
        ))
    } else {
        let err = String::from_utf8_lossy(stderr).trim().to_string();
        Err(if err.is_empty() {
            format!("git exited with status {status}")
        } else {
            err
        })
    }
}

/// The git executable. On macOS `/usr/bin/git` is an xcrun shim that re-resolves
/// the developer directory on every call: 41 ms per spawn vs 15 ms for the real
/// binary (measured), and a refresh spawns ~15 of them. When PATH would pick the
/// shim — always, for an app launched from Finder — ask xcrun once instead.
fn git_bin() -> &'static PathBuf {
    static BIN: OnceLock<PathBuf> = OnceLock::new();
    BIN.get_or_init(|| {
        #[cfg(target_os = "macos")]
        {
            let on_path = std::env::var_os("PATH").and_then(|p| {
                std::env::split_paths(&p)
                    .map(|d| d.join("git"))
                    .find(|f| f.is_file())
            });
            if on_path.as_deref() == Some(std::path::Path::new("/usr/bin/git")) {
                let real = Command::new("/usr/bin/xcrun")
                    .args(["--find", "git"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()));
                if let Some(real) = real.filter(|p| p.is_file()) {
                    return real;
                }
            }
        }
        PathBuf::from("git")
    })
}

/// Lines of a diff the UI shows. `git_capped` stops reading (and kills git) past
/// this, or past `DIFF_MAX_BYTES` for minified one-line files — a vendored bundle's
/// diff measured 1.15 MB / 26k lines and 1.6 s, all of it thrown away by the UI.
const DIFF_MAX_LINES: usize = 600;
const DIFF_MAX_BYTES: u64 = 512 * 1024;
pub const DIFF_TRUNCATED: &str = "… diff truncated";

/// Like `git_ok`, but returns at most `DIFF_MAX_LINES` lines, followed by a
/// `DIFF_TRUNCATED` line when there was more.
fn git_capped(repo: &str, args: &[&str], allow_one: bool) -> Result<String, String> {
    let mut child = git_cmd(repo, args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to run git: {e}"))?;
    let stderr = drain_stderr(&mut child);
    let (mut text, truncated) = match read_capped(child.stdout.take()) {
        Ok(r) => r,
        Err(e) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
    };
    if truncated {
        let _ = child.kill();
        let _ = child.wait();
        if !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(DIFF_TRUNCATED);
        return Ok(text);
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    finish(status, &[], &stderr.join().unwrap_or_default(), allow_one).map(|_| text)
}

/// Up to `DIFF_MAX_LINES` lines / `DIFF_MAX_BYTES` bytes, and whether there was more.
fn read_capped(stdout: Option<std::process::ChildStdout>) -> Result<(String, bool), String> {
    let stdout = stdout.ok_or("git stdout missing")?;
    let mut reader = BufReader::new(stdout.take(DIFF_MAX_BYTES));
    let mut text = String::new();
    let mut line = Vec::new();
    for _ in 0..DIFF_MAX_LINES {
        line.clear();
        if reader.read_until(b'\n', &mut line).map_err(|e| e.to_string())? == 0 {
            // EOF of the real stream, or of the byte cap.
            return Ok((text, reader.into_inner().limit() == 0));
        }
        text.push_str(&String::from_utf8_lossy(&line));
    }
    let more = !reader.fill_buf().map_err(|e| e.to_string())?.is_empty();
    Ok((text, more || reader.get_ref().limit() == 0))
}

/// Reads a child's stderr on its own thread. Reading it only after stdout let a
/// chatty stderr (an external diff or textconv helper) fill its pipe and stall
/// git while we waited on stdout — `Command::output` drains both at once.
fn drain_stderr(child: &mut Child) -> std::thread::JoinHandle<Vec<u8>> {
    let pipe = child.stderr.take();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = pipe {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    })
}

fn git_ok(repo: &str, args: &[&str], allow_one: bool) -> Result<String, String> {
    git_full(repo, args, allow_one).map(|(stdout, _)| stdout)
}

fn git(repo: &str, args: &[&str]) -> Result<String, String> {
    git_ok(repo, args, false)
}

/// `git` for argv that has to be owned (pathspecs and refs built at runtime).
fn git_owned(repo: &str, args: &[String]) -> Result<String, String> {
    git(repo, &args.iter().map(String::as_str).collect::<Vec<_>>())
}

/// git version of a for-each-ref line: fields separated by NUL. The app lists with
/// `REF_FORMAT_FAST` (same leading fields); tests use this as ground truth.
#[cfg(test)]
const REF_FORMAT: &str =
    "%(HEAD)%00%(refname:lstrip=2)%00%(upstream:lstrip=2)%00%(upstream:track)%00%(committerdate:unix)%00%(subject)";

/// Names use `lstrip=2`, not `:short`: `:short` disambiguates ("heads/main" when
/// a tag "main" exists), which matches nothing the frontend compares it with.
/// The same fields plus the full ref name, object id and upstream ref, which key
/// the ahead/behind cache; `%(upstream:track)` is left empty (see `get_branches`).
const REF_FORMAT_FAST: &str =
    "%(HEAD)%00%(refname:lstrip=2)%00%(upstream:lstrip=2)%00%00%(committerdate:unix)%00%(subject)%00%(refname)%00%(objectname)%00%(upstream)";

const LOG_FORMAT: &str = "%H%x00%P%x00%s%x00%ct%x00%D";
// Detail: author, then body; the trailing NUL separates it from --name-status.
const SHOW_FORMAT: &str = "%H%x00%P%x00%s%x00%ct%x00%D%x00%an%x00%ae%x00%b%x00";

// ---- pure parsers ----

/// Parse "[ahead 2, behind 1]" / "[ahead 3]" / "[behind 4]" / "" / "[gone]".
pub fn parse_upstream_track(track: &str) -> (u32, u32) {
    let inner = track.trim().trim_start_matches('[').trim_end_matches(']');
    let mut ahead = 0;
    let mut behind = 0;
    for part in inner.split(',') {
        let part = part.trim();
        if let Some(n) = part.strip_prefix("ahead ") {
            ahead = n.trim().parse().unwrap_or(0);
        } else if let Some(n) = part.strip_prefix("behind ") {
            behind = n.trim().parse().unwrap_or(0);
        }
    }
    (ahead, behind)
}

/// Parse one NUL-separated for-each-ref line into a BranchInfo.
/// `is_remote` sets the flag and suppresses upstream/ahead/behind for remotes.
/// Returns None for malformed lines (incl. an unparseable date — dropping the
/// branch beats rendering a fabricated 1970 timestamp) or remote HEAD pointers.
pub fn parse_for_each_ref_line(line: &str, is_remote: bool) -> Option<BranchInfo> {
    let f: Vec<&str> = line.split('\u{0}').collect();
    if f.len() < 6 {
        return None;
    }
    let name = f[1].to_string();
    if name.is_empty() || (is_remote && name.ends_with("/HEAD")) {
        return None;
    }
    let (upstream, ahead, behind) = if is_remote {
        (None, 0, 0)
    } else {
        let up = if f[2].is_empty() {
            None
        } else {
            Some(f[2].to_string())
        };
        let (a, b) = parse_upstream_track(f[3]);
        (up, a, b)
    };
    Some(BranchInfo {
        is_current: f[0] == "*",
        name,
        is_remote,
        upstream,
        ahead,
        behind,
        last_commit_time: f[4].parse().ok()?,
        last_commit_subject: f[5].to_string(),
    })
}

/// Clean %D ref decorations: strip the "HEAD -> " prefix, tags as "tag:v1.0".
/// A bare "HEAD" is kept — %D only emits it when HEAD is detached, and that pill
/// is the only place the user can see where a detached checkout landed.
fn clean_refs(d: &str) -> Vec<String> {
    d.split(", ")
        .filter_map(|r| {
            let r = r.trim();
            if r.is_empty() {
                None
            } else if let Some(rest) = r.strip_prefix("HEAD -> ") {
                Some(rest.to_string())
            } else if let Some(tag) = r.strip_prefix("tag: ") {
                Some(format!("tag:{tag}"))
            } else {
                Some(r.to_string())
            }
        })
        .collect()
}

/// Parse one NUL-separated `git log` line (LOG_FORMAT) into a CommitInfo.
/// None for malformed lines, including an unparseable commit date.
pub fn parse_log_line(line: &str) -> Option<CommitInfo> {
    let f: Vec<&str> = line.splitn(5, '\u{0}').collect();
    if f.len() < 5 {
        return None;
    }
    Some(CommitInfo {
        hash: f[0].to_string(),
        parents: f[1].split_whitespace().map(String::from).collect(),
        subject: f[2].to_string(),
        timestamp: f[3].parse().ok()?,
        refs: clean_refs(f[4]),
    })
}

/// One entry per destination path. The second field of a rename/copy
/// is the original path, not another changed file.
fn status_entries(out: &str) -> impl Iterator<Item = (char, char, &str)> {
    let mut entries = out.split('\0');
    std::iter::from_fn(move || loop {
        let entry = entries.next()?;
        if entry.len() < 4 {
            continue;
        }
        let b = entry.as_bytes();
        let (x, y) = (b[0] as char, b[1] as char);
        if x == 'R' || x == 'C' || y == 'R' || y == 'C' {
            entries.next();
        }
        return Some((x, y, &entry[3..]));
    })
}

/// Parse `git status --porcelain=v1 -z` into staged and unstaged file lists.
pub fn parse_status_porcelain(out: &str) -> WorkingStatus {
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    for (x, y, path) in status_entries(out) {
        let path = path.to_string();
        // Merge conflicts (UU, AA, DD, U?): one "U" entry under unstaged — staging
        // it is `git add`, i.e. "mark resolved".
        if x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D') {
            unstaged.push(FileChange { status: "U".to_string(), path });
            continue;
        }
        if x == '?' {
            unstaged.push(FileChange { status: "?".to_string(), path }); // untracked
            continue;
        }
        if x != ' ' {
            staged.push(FileChange { status: x.to_string(), path: path.clone() });
        }
        if y != ' ' {
            unstaged.push(FileChange { status: y.to_string(), path });
        }
    }
    WorkingStatus { staged, unstaged }
}

/// Staged rename pairs from `git status --porcelain=v1 -z` as (new, original).
/// The frontend only ever sees the new path, but `git restore --staged <new>` alone
/// leaves the original staged as a deletion — both sides have to be restored.
/// Copies are not paired: their source is unchanged by the copy, and restoring
/// it would unstage the source's own edits.
pub fn parse_staged_rename_pairs(out: &str) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    let mut entries = out.split('\u{0}');
    while let Some(entry) = entries.next() {
        if entry.len() < 4 {
            continue;
        }
        let (x, y) = (entry.as_bytes()[0] as char, entry.as_bytes()[1] as char);
        if x == 'R' || x == 'C' || y == 'R' || y == 'C' {
            let Some(orig) = entries.next() else { break };
            if x == 'R' {
                pairs.push((entry[3..].to_string(), orig.to_string()));
            }
        }
    }
    pairs
}

/// Parse `git worktree list --porcelain` into records. Records are separated by a
/// blank line; the first record is the main worktree. `dirty` is left false here —
/// it needs a per-worktree git call, filled in by `get_worktrees`.
pub fn parse_worktree_list(out: &str) -> Vec<WorktreeInfo> {
    let mut result = Vec::new();
    let mut cur: Option<WorktreeInfo> = None;
    let flush = |cur: &mut Option<WorktreeInfo>, result: &mut Vec<WorktreeInfo>| {
        if let Some(w) = cur.take() {
            result.push(w);
        }
    };
    for line in out.lines() {
        if line.is_empty() {
            flush(&mut cur, &mut result);
            continue;
        }
        let (key, val) = line.split_once(' ').unwrap_or((line, ""));
        match key {
            "worktree" => {
                flush(&mut cur, &mut result); // defensive: records are blank-separated
                cur = Some(WorktreeInfo {
                    path: val.to_string(),
                    branch: None,
                    head: String::new(),
                    is_main: result.is_empty(), // main worktree is listed first
                    dirty: false,
                    locked: false,
                    prunable: false,
                });
            }
            "HEAD" => {
                if let Some(w) = cur.as_mut() {
                    w.head = val.to_string();
                }
            }
            "branch" => {
                if let Some(w) = cur.as_mut() {
                    w.branch = Some(val.strip_prefix("refs/heads/").unwrap_or(val).to_string());
                }
            }
            "locked" => {
                if let Some(w) = cur.as_mut() {
                    w.locked = true;
                }
            }
            "prunable" => {
                if let Some(w) = cur.as_mut() {
                    w.prunable = true;
                }
            }
            _ => {} // "detached", "bare" — branch stays None
        }
    }
    flush(&mut cur, &mut result);
    result
}

// ---- git invocations ----

/// Focus and branch navigation only need the listing, not a status in every checkout.
pub fn worktree_metadata(repo: &str) -> Result<Vec<WorktreeInfo>, String> {
    let out = git(repo, &["worktree", "list", "--porcelain"])?;
    Ok(parse_worktree_list(&out))
}

/// The Worktrees tab also displays and filters by dirtiness.
pub fn get_worktrees(repo: &str) -> Result<Vec<WorktreeInfo>, String> {
    let mut worktrees = worktree_metadata(repo)?;
    // In parallel: one status per worktree, serially, measured 2.3 s for 11 of them
    // (each 70–800 ms). ponytail: one thread per worktree; a pool if anyone has 100.
    std::thread::scope(|s| {
        // bare worktrees have no HEAD/working tree
        for w in worktrees.iter_mut().filter(|w| !w.head.is_empty()) {
            s.spawn(move || w.dirty = is_dirty(&w.path));
        }
    });
    Ok(worktrees)
}

/// True if the worktree at `path` has any staged or unstaged change. Best-effort:
/// a stale/unreadable path reports clean rather than erroring the whole listing.
fn is_dirty(path: &str) -> bool {
    // -unormal (not -uall): we only need "is anything dirty", and normal mode
    // stops descending into untracked directories — much cheaper on big trees.
    git(path, &["status", "--porcelain", "--untracked-files=normal"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

/// Ahead/behind counts keyed by (branch commit, upstream commit). In a full
/// clone the pair of commits determines the answer, so entries never go stale —
/// only unused. Shallow clones skip the cache: deepening changes reachability
/// without changing either commit. (Replace refs and grafts would too — ignored.)
type AheadBehind = HashMap<(String, String), (u32, u32)>;
static AHEAD_BEHIND: LazyLock<Mutex<AheadBehind>> = LazyLock::new(Default::default);

// Keep small, recently used listings together so switching projects (or
// opening Worktrees) doesn't evict every range. Always fit one full listing.
const RANGE_BUDGET: usize = 256;

fn remember_counts(cache: &mut AheadBehind, fresh: AheadBehind) {
    if cache.len() + fresh.len() > RANGE_BUDGET {
        *cache = fresh;
    } else {
        cache.extend(fresh);
    }
}

/// Above this many uncached pairs, one `%(upstream:track)` pass beats a
/// `rev-list` per pair.
const MAX_SINGLE_COUNTS: usize = 8;

/// One listing row: the branch, its commit, and its upstream's full ref name.
type Listed<'a> = (BranchInfo, &'a str, &'a str);

/// `for-each-ref` over heads AND remotes (remotes supply upstream commit ids even
/// when they aren't shown). `track` fills `%(upstream:track)` — the expensive atom,
/// which walks history per tracked branch: 0.4–0.6 s vs 0.1–0.2 s without, measured
/// on 969 branches.
fn list_refs(repo: &str, track: bool) -> Result<String, String> {
    let format = if track {
        REF_FORMAT_FAST.replacen("%00%00", "%00%(upstream:track)%00", 1)
    } else {
        REF_FORMAT_FAST.to_string()
    };
    git(repo, &["for-each-ref", &format!("--format={format}"), "refs/heads", "refs/remotes"])
}

/// Rows to show, plus every listed ref's commit (to look upstreams up in).
fn parse_refs(out: &str, include_remotes: bool) -> (Vec<Listed<'_>>, HashMap<&str, &str>) {
    let mut commit_of = HashMap::new();
    let mut rows = Vec::new();
    for line in out.lines() {
        let f: Vec<&str> = line.split('\u{0}').collect();
        if f.len() < 9 {
            continue;
        }
        commit_of.insert(f[6], f[7]);
        let is_remote = f[6].starts_with("refs/remotes/");
        if is_remote && !include_remotes {
            continue;
        }
        if let Some(b) = parse_for_each_ref_line(line, is_remote) {
            rows.push((b, f[7], f[8]));
        }
    }
    (rows, commit_of)
}

/// The (branch commit, upstream commit) pair a row's counts depend on; None for
/// remotes, untracked branches, and an upstream whose ref is gone ("[gone]" = 0/0).
fn pair(row: &Listed, commit_of: &HashMap<&str, &str>) -> Option<(String, String)> {
    let (b, commit, upstream) = row;
    if b.is_remote || upstream.is_empty() {
        return None;
    }
    commit_of.get(upstream).map(|up| (commit.to_string(), up.to_string()))
}

pub fn get_branches(repo: &str, include_remotes: bool) -> Result<Vec<BranchInfo>, String> {
    if is_shallow(repo) {
        let out = list_refs(repo, true)?;
        return Ok(parse_refs(&out, include_remotes).0.into_iter().map(|r| r.0).collect());
    }
    let out = list_refs(repo, false)?;
    let (mut rows, commit_of) = parse_refs(&out, include_remotes);
    let mut cache = lock(&AHEAD_BEHIND);
    let mut fresh = AheadBehind::new();
    // Branches can share both tips. Count each distinct range once, and
    // leave the listing's default 0/0 alone when the tips are identical.
    let mut misses = HashMap::new();
    for (i, row) in rows.iter_mut().enumerate() {
        let Some(key) = pair(row, &commit_of) else { continue };
        if key.0 == key.1 {
            continue;
        }
        match cache.get(&key) {
            Some(&ab) => {
                (row.0.ahead, row.0.behind) = ab;
                fresh.insert(key, ab);
            }
            None => {
                misses.entry(key).or_insert_with(Vec::new).push(i);
                if misses.len() > MAX_SINGLE_COUNTS {
                    break; // the bulk path below re-reads every row
                }
            }
        }
    }
    if misses.len() <= MAX_SINGLE_COUNTS {
        // Keep the ranges beside their row indices in the same order as the jobs.
        let misses: Vec<_> = misses.into_iter().collect();
        let counted: Vec<Option<(u32, u32)>> = std::thread::scope(|s| {
            let jobs: Vec<_> = misses
                .iter()
                .map(|((b, u), _)| s.spawn(move || count_ahead_behind(repo, b, u)))
                .collect();
            jobs.into_iter().map(|j| j.join().ok().flatten()).collect()
        });
        if counted.iter().all(Option::is_some) {
            for ((key, indices), ab) in misses.into_iter().zip(counted.into_iter().flatten()) {
                for i in indices {
                    (rows[i].0.ahead, rows[i].0.behind) = ab;
                }
                fresh.insert(key, ab);
            }
            remember_counts(&mut cache, fresh);
            return Ok(rows.into_iter().map(|r| r.0).collect());
        }
    }
    // Many misses (first load, a fetch), or a count failed: one listing with track.
    // One for-each-ref isn't an atomic snapshot — a ref can move while it runs, so a
    // row's count may belong to other commits than the ones it prints. Only pairs
    // identical in the listings before and after it get cached.
    // ponytail: a ref that moves and moves back mid-listing still slips through.
    let before: HashMap<String, (String, String)> = rows
        .iter()
        .filter_map(|r| Some((r.0.name.clone(), pair(r, &commit_of)?)))
        .collect();
    drop(rows);
    let out = list_refs(repo, true)?;
    let (rows, commit_of) = parse_refs(&out, include_remotes);
    let after_out = list_refs(repo, false)?;
    let (after_rows, after_commit_of) = parse_refs(&after_out, include_remotes);
    let after: HashMap<&str, (String, String)> = after_rows
        .iter()
        .filter_map(|r| Some((r.0.name.as_str(), pair(r, &after_commit_of)?)))
        .collect();
    let mut fresh = AheadBehind::new();
    for row in &rows {
        let Some(key) = pair(row, &commit_of) else { continue };
        let name = row.0.name.as_str();
        if key.0 != key.1 && before.get(name) == Some(&key) && after.get(name) == Some(&key) {
            fresh.insert(key, (row.0.ahead, row.0.behind));
        }
    }
    remember_counts(&mut cache, fresh);
    Ok(rows.into_iter().map(|r| r.0).collect())
}

/// (ahead, behind) of `branch` relative to `upstream`, both commit ids.
fn count_ahead_behind(repo: &str, branch: &str, upstream: &str) -> Option<(u32, u32)> {
    let out = git(repo, &["rev-list", "--left-right", "--count", &format!("{branch}...{upstream}")]).ok()?;
    let mut n = out.split_whitespace().map(|x| x.parse().ok());
    Some((n.next()??, n.next()??))
}

/// Whether `repo` is a shallow clone. Asked every refresh (one ~15 ms spawn):
/// remembering the answer, or the git dir, misjudged a path reused by another clone.
/// Unknown → true, which only means the uncached path.
fn is_shallow(repo: &str) -> bool {
    git(repo, &["rev-parse", "--is-shallow-repository"]).map_or(true, |o| o.trim() != "false")
}

/// argv for `git log`. The trailing `--` is load-bearing: without it a ref that
/// also names a path (branch "docs" + a docs/ directory) either errors as
/// ambiguous or, once the branch is gone, silently becomes a pathspec filter.
fn log_args(refs: &[String], skip: u32, limit: u32, query: &str) -> Vec<String> {
    let mut args = vec![
        "log".to_string(),
        format!("--skip={skip}"),
        format!("--max-count={limit}"),
        "--date-order".to_string(),
        format!("--format={LOG_FORMAT}"),
    ];
    if !query.is_empty() {
        // Literal, case-insensitive match against the full message (subject + body).
        args.extend(["--regexp-ignore-case", "--fixed-strings"].map(String::from));
        args.push(format!("--grep={query}"));
    }
    if refs.is_empty() {
        // HEAD too: a commit made on a detached HEAD is on no branch. --ignore-missing
        // skips it while unborn (no commits yet) instead of failing the log.
        args.extend(["--ignore-missing", "--branches", "--remotes", "--tags", "HEAD"].map(String::from));
    } else {
        args.extend(refs.iter().cloned());
    }
    args.push("--".to_string());
    args
}

/// With one starting revision and one parent at every step, Git never
/// has two candidates to order, even when commit clocks run backwards.
/// Never accept dropped rows. A short walk must reach a root.
fn linear_page(out: &str, limit: u32) -> Option<Vec<CommitInfo>> {
    let rows: Vec<_> = out.lines().map(parse_log_line).collect::<Option<_>>()?;
    if rows.len() != limit as usize && !rows.last()?.parents.is_empty() {
        return None;
    }
    for pair in rows.windows(2) {
        if pair[0].parents.len() != 1 || pair[0].parents[0] != pair[1].hash {
            return None;
        }
    }
    Some(rows)
}

/// Only the unfiltered prefix of one literal branch, never a revision range.
fn can_try_linear(refs: &[String], skip: u32, query: &str) -> bool {
    let [name] = refs else { return false };
    skip == 0 && query.is_empty() && !name.is_empty() && !name.starts_with('-')
        && !name.contains("..") && !name.contains(['^', '~', ':', '{', '}'])
}

/// Log the union of the given refs. Empty `refs` means all branches/remotes/tags
/// and HEAD.
/// A non-empty `query` filters by commit message; a query that is a (≥7 char)
/// hash prefix of a real commit returns just that commit instead.
pub fn get_log(
    repo: &str,
    refs: &[String],
    skip: u32,
    limit: u32,
    query: &str,
    seq: u64,
    linear_hint: bool,
) -> Result<Vec<CommitInfo>, String> {
    let query = query.trim();
    // Changing the branch filter discards the old page even if the text
    // stayed the same. Pagination and refresh keep the same search alive.
    let key = search_key(repo, refs, query);
    claim(&key, seq);
    // Hex-only, so it can't smuggle an option into rev-parse.
    if query.len() >= 7 && query.chars().all(|c| c.is_ascii_hexdigit()) {
        let spec = format!("{query}^{{commit}}");
        if let Ok(hash) = git(repo, &["rev-parse", "--verify", "--quiet", &spec]) {
            if skip > 0 {
                return Ok(Vec::new());
            }
            let out = git(repo, &["log", "-1", &format!("--format={LOG_FORMAT}"), hash.trim()])?;
            return Ok(out.lines().filter_map(parse_log_line).collect());
        }
    }
    let args = log_args(refs, skip, limit, query);
    // --date-order can traverse the whole repository before the first row.
    // A prior straight page is only a hint. Read Git again and prove the
    // ordering on the new rows. A new merge falls through to the usual walk.
    if linear_hint && can_try_linear(refs, skip, query) {
        let fast: Vec<_> = args.iter().map(String::as_str).filter(|a| *a != "--date-order").collect();
        if let Ok(out) = git(repo, &fast) {
            if let Some(rows) = linear_page(&out, limit) {
                return Ok(rows);
            }
        }
    }
    let out = if query.is_empty() {
        git_owned(repo, &args)?
    } else {
        search(repo, &args, key)?
    };
    Ok(out.lines().filter_map(parse_log_line).collect())
}

/// Log-request bookkeeping, under one lock so "which request is newest" and "kill
/// the searches it replaces" happen together. A search with few matches walks all
/// of history (0.6–0.76 s on a 13k-commit repo, measured), and the frontend
/// discards a superseded one's result — so a newer request kills it.
struct Searches {
    /// The newest request seen: (frontend sequence number, key). Requests run on
    /// parallel workers, so arrival order isn't request order; the frontend's is.
    latest: (u64, String),
    /// Running searches, keyed by repo + ordered refs + query.
    running: Vec<(String, Child)>,
}
static SEARCHES: Mutex<Searches> = Mutex::new(Searches { latest: (0, String::new()), running: Vec::new() });

/// Returned for a search a newer request replaced. The frontend has already moved
/// on and drops it (its live/generation check fails), so no one sees this text.
const SUPERSEDED: &str = "search superseded";

fn search_key(repo: &str, refs: &[String], query: &str) -> String {
    // Paths and Git arguments cannot contain NUL, refs cannot contain LF.
    format!("{repo}\0{}\0{query}", refs.join("\n"))
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// If this is the newest request, kills running searches for anything else. A
/// refresh or next page of the current search shares its key, so it never kills
/// it. An older request still runs; it just kills nothing. Nothing is ever refused,
/// so a reloaded webview whose clock went back loses only cancellation (until its
/// stamps pass the old ones), never results.
fn claim(key: &str, seq: u64) {
    let doomed: Vec<(String, Child)> = {
        let mut st = lock(&SEARCHES);
        if seq < st.latest.0 {
            return;
        }
        st.latest = (seq, key.to_string());
        let (keep, doomed) = std::mem::take(&mut st.running).into_iter().partition(|(k, _)| k == key);
        st.running = keep;
        doomed
    };
    // Outside the lock: reaping a child stuck in I/O must not block other requests.
    for (_, mut child) in doomed {
        let _ = child.kill(); // its owner reads EOF, finds it gone, returns SUPERSEDED
        let _ = child.wait();
    }
}

fn search(repo: &str, args: &[String], key: String) -> Result<String, String> {
    let mut child = git_cmd(repo, args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to run git: {e}"))?;
    let stderr = drain_stderr(&mut child);
    let stdout = child.stdout.take();
    let pid = child.id();
    // ponytail: a newer request that claimed just before this push misses this
    // child; it then runs to completion and its result is discarded.
    lock(&SEARCHES).running.push((key.clone(), child));
    let mut out = Vec::new();
    if let Some(mut s) = stdout {
        let _ = s.read_to_end(&mut out);
    }
    let mine = {
        let mut st = lock(&SEARCHES);
        let at = st.running.iter().position(|(k, c)| c.id() == pid && *k == key);
        at.map(|i| st.running.swap_remove(i).1)
    };
    let Some(mut child) = mine else {
        return Err(SUPERSEDED.to_string()); // killed (and reaped) by claim
    };
    let status = child.wait().map_err(|e| e.to_string())?;
    finish(status, &out, &stderr.join().unwrap_or_default(), false).map(|(o, _)| o)
}

pub fn get_commit(repo: &str, hash: &str) -> Result<CommitDetail, String> {
    // One spawn for metadata and file list: SHOW_FORMAT ends in a NUL, after which
    // git prints the --name-status entries.
    // --diff-merges=first-parent: plain `git show` uses the combined diff for
    // merges, which lists (almost) no files; the diff vs the first parent is
    // what the detail panel should show. No effect on non-merge commits.
    // -z: core.quotepath=false (see git_full) leaves non-ASCII alone, but git
    // still C-quotes paths with '"', '\\' or control characters.
    let out = git(
        repo,
        &[
            "show",
            "--name-status",
            "-z",
            "--diff-merges=first-parent",
            &format!("--format={SHOW_FORMAT}"),
            hash,
        ],
    )?;
    let f: Vec<&str> = out.splitn(9, '\u{0}').collect();
    if f.len() < 9 {
        return Err("unexpected git show output".to_string());
    }
    let commit = CommitInfo {
        hash: f[0].to_string(),
        parents: f[1].split_whitespace().map(String::from).collect(),
        subject: f[2].to_string(),
        timestamp: f[3].parse().map_err(|_| "unexpected git show output".to_string())?,
        refs: clean_refs(f[4]),
    };
    let (author_name, author_email) = (f[5].to_string(), f[6].to_string());
    let body = f[7].trim_end().to_string();
    // The file list follows the format's NUL after a "\0\n" separator.
    let files = parse_name_status_z(f[8].trim_start_matches(['\0', '\n']))
        .into_iter()
        .map(|(status, path)| FileChange { status, path })
        .collect();

    Ok(CommitDetail { commit, author_name, author_email, body, files })
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RepoStat {
    dirty: usize,
    ahead: u32,
    behind: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<WorkingStatus>,
}

/// The project rail only needs the main checkout's counts. Ask status for
/// its branch header instead of walking every branch and sending all files.
pub fn repo_stat(repo: &str, include_status: bool) -> Result<RepoStat, String> {
    let out = git(repo, &["status", "--porcelain=v1", "-z", "--branch", "--ahead-behind", "--untracked-files=all"])?;
    let (header, files) = out.split_once('\0').ok_or("missing status branch header")?;
    // Under LC_ALL=C the optional suffix is the same as %(upstream:track).
    let (ahead, behind) = header.rsplit_once(" [").map_or((0, 0), |(_, track)| parse_upstream_track(track));
    let dirty = status_entries(files).map(|(_, _, path)| path).collect::<HashSet<_>>().len();
    let status = include_status.then(|| parse_status_porcelain(files));
    Ok(RepoStat { dirty, ahead, behind, status })
}

pub fn get_status(repo: &str) -> Result<WorkingStatus, String> {
    let out = git(repo, &["status", "--porcelain=v1", "-z", "--untracked-files=all"])?;
    Ok(parse_status_porcelain(&out))
}

/// Unified diff for one path. `staged` diffs the index against HEAD; otherwise
/// the worktree against the index. `untracked` files have no other side, so we
/// diff against /dev/null to render the whole file as additions.
// ponytail: /dev/null is the special token git understands on all platforms for
// --no-index; fine for this macOS app.
pub fn diff_file(repo: &str, path: &str, staged: bool, untracked: bool) -> Result<String, String> {
    if untracked {
        return git_capped(repo, &["diff", "--no-index", "--", "/dev/null", path], true);
    }
    if !staged {
        return git_capped(repo, &["diff", "--", &literal(path)], false);
    }
    let names = git(repo, &["diff", "--cached", "--name-status", "-z", "-M"])?;
    diff_paths(repo, &["diff", "--cached", "-M"], &names, path)
}

/// Unified diff for one path as changed by a commit (vs its first parent).
/// `git show` handles root commits (no parent) for free; first-parent keeps
/// merge diffs consistent with the file list from `get_commit`.
pub fn diff_commit_file(repo: &str, hash: &str, path: &str) -> Result<String, String> {
    let show = ["show", "--format=", "--diff-merges=first-parent", "-M", hash];
    let names = git(repo, &[&show[..], &["--name-status", "-z"]].concat())?;
    diff_paths(repo, &show, &names, path)
}

/// `git <head> -- <path>` capped, with the file's old path added when `names`
/// (`--name-status -z -M` of the same diff) shows a rename: filtered by the new
/// path alone, git shows a pure rename as a whole-file addition.
fn diff_paths(repo: &str, head: &[&str], names: &str, path: &str) -> Result<String, String> {
    let mut args = with_paths(head, &[path.to_string()]);
    if let Some(old) = renamed_from(names, path) {
        args.push(literal(&old));
    }
    git_capped(repo, &args.iter().map(String::as_str).collect::<Vec<_>>(), false)
}

/// The old path of `path` if `names` (`--name-status -z`) lists it as renamed.
fn renamed_from(names: &str, path: &str) -> Option<String> {
    let mut it = names.split('\0').filter(|t| !t.is_empty());
    while let Some(st) = it.next() {
        let old = it.next()?;
        if st.starts_with('R') || st.starts_with('C') {
            let new = it.next()?;
            if st.starts_with('R') && new == path {
                return Some(old.to_string());
            }
        }
    }
    None
}

/// Wrap a path as an exact pathspec. `--` only stops option parsing — git still
/// globs pathspecs, so a file literally named "report[1].txt" would otherwise
/// also match (and stage, revert or delete) its sibling "report1.txt".
fn literal(path: &str) -> String {
    format!(":(literal){path}")
}

/// Build `[cmd..., "--", literal pathspecs...]`.
fn with_paths(head: &[&str], paths: &[String]) -> Vec<String> {
    let mut args: Vec<String> = head.iter().map(|s| s.to_string()).collect();
    args.push("--".to_string());
    args.extend(paths.iter().map(|p| literal(p)));
    args
}

/// Run `git <head>` with literal pathspecs fed NUL-separated on stdin, not argv:
/// "Unstage all" over ~60k files overflows the argv limit (E2BIG) otherwise.
fn git_stdin_paths(repo: &str, head: &[&str], paths: &[String]) -> Result<(), String> {
    let mut input = Vec::new();
    for p in paths {
        input.extend_from_slice(literal(p).as_bytes());
        input.push(0);
    }
    let mut cmd = git_cmd(repo, head);
    cmd.args(["--pathspec-from-file=-", "--pathspec-file-nul"]);
    let out = output_with_stdin(cmd, input)?;
    finish(out.status, &out.stdout, &out.stderr, false).map(|_| ())
}

/// Run `cmd` with `input` on stdin, capturing stdout and stderr.
fn output_with_stdin(mut cmd: Command, input: Vec<u8>) -> Result<std::process::Output, String> {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to run git: {e}"))?;
    let mut stdin = child.stdin.take().expect("stdin is piped");
    // On a thread: git can fill its output pipes before it has read all input.
    // A write error (git exited early) surfaces as git's own error.
    let writer = std::thread::spawn(move || stdin.write_all(&input));
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let _ = writer.join();
    Ok(out)
}

/// Commit the index with `message`, fed on stdin (any length, no argv quoting).
/// Hooks and signing run as the user configured them. Returns the new short hash.
/// Errors keep stdout as well as stderr: "nothing to commit" and most hook output
/// (lint failures, etc.) are printed there.
pub fn commit(repo: &str, message: &str) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err("Commit message is empty".to_string());
    }
    let out = output_with_stdin(git_cmd(repo, &["commit", "-q", "-F", "-"]), message.as_bytes().to_vec())?;
    if !out.status.success() {
        let text = [&out.stderr[..], &out.stdout[..]]
            .iter()
            .map(|b| String::from_utf8_lossy(b).trim().to_string())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        return Err(if text.is_empty() { format!("git commit failed ({})", out.status) } else { text });
    }
    Ok(git(repo, &["rev-parse", "--short", "HEAD"])?.trim().to_string())
}

/// Push the branch checked out in `repo` (a worktree path) to its upstream, or
/// publish it to origin when it has none.
pub fn push_head(repo: &str) -> Result<(), String> {
    let branch = git(repo, &["symbolic-ref", "--short", "-q", "HEAD"])
        .map_err(|_| "HEAD is detached; there is no branch to push".to_string())?;
    push(repo, branch.trim_end_matches('\n'), None, true, false)
}

// ---- write / network ops ----

/// Stage paths into the index (`git add` — covers modified, deleted, untracked).
pub fn stage(repo: &str, paths: &[String]) -> Result<(), String> {
    git_stdin_paths(repo, &["add"], paths)
}

/// Unstage paths, leaving worktree contents untouched. A staged rename is one
/// index entry with two paths but the frontend only knows the new one, so we
/// re-read status here and restore the original alongside it — otherwise the
/// original is left staged as a deletion of a file the user never touched.
pub fn unstage(repo: &str, paths: &[String]) -> Result<(), String> {
    let status = git(repo, &["status", "--porcelain=v1", "-z", "--untracked-files=no"])?;
    let mut all = paths.to_vec();
    // Each staged rename has its own original, so dedupe only against the request.
    let requested: HashSet<&str> = paths.iter().map(String::as_str).collect();
    for (new, orig) in parse_staged_rename_pairs(&status) {
        if requested.contains(new.as_str()) && !requested.contains(orig.as_str()) {
            all.push(orig);
        }
    }
    // Before the first commit there's no HEAD to restore from: drop the entries
    // (-f: `rm` otherwise refuses a file edited again since it was staged).
    if git(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_err() {
        return git_stdin_paths(repo, &["rm", "--cached", "-q", "-f", "--ignore-unmatch"], &all);
    }
    git_stdin_paths(repo, &["restore", "--staged"], &all)
}

/// Discard worktree changes. `untracked` files are removed from disk (`git clean`);
/// tracked files are reverted to their index contents (`git restore`). Destructive.
/// A tracked file since replaced by a non-empty folder is refused: restoring it
/// would delete everything in the folder, untracked and ignored files included.
/// (A submodule's folder, which has its own .git, restores as a no-op.)
pub fn discard(repo: &str, paths: &[String], untracked: bool) -> Result<(), String> {
    if !untracked {
        let root = std::path::Path::new(repo);
        let is_folder = |p: &String| {
            let d = root.join(p);
            d.symlink_metadata().is_ok_and(|m| m.is_dir())
                && !d.join(".git").exists()
                && std::fs::read_dir(&d).is_ok_and(|mut r| r.next().is_some())
        };
        if let Some(p) = paths.iter().find(|p| is_folder(p)) {
            return Err(format!("{p} is now a folder with files in it; discarding would delete them"));
        }
    }
    let head: &[&str] = if untracked { &["clean", "-f"] } else { &["restore"] };
    git_owned(repo, &with_paths(head, paths)).map(|_| ())
}

/// Check out a ref. The trailing `--` forces `ref_name` to be read as a revision:
/// a branch that also names a directory ("docs") is otherwise rejected as
/// ambiguous. A remote branch ("team/topic") switches to the same-named local
/// branch when there is one, else creates it tracking exactly that remote branch:
/// git's DWIM on the bare name would track checkout.defaultRemote's copy instead
/// (or refuse when several remotes have one).
pub fn checkout(repo: &str, ref_name: &str) -> Result<(), String> {
    let has = |r: &str| git(repo, &["show-ref", "--verify", "--quiet", r]).is_ok();
    let remote_ref = format!("refs/remotes/{ref_name}");
    if !has(&format!("refs/heads/{ref_name}")) && has(&remote_ref) {
        let remotes = git(repo, &["remote"])?;
        // The shortest rest = the longest matching remote name ("my/fork").
        let local = remotes
            .lines()
            .filter_map(|r| ref_name.strip_prefix(r)?.strip_prefix('/'))
            .min_by_key(|n| n.len());
        if let Some(local) = local {
            return if has(&format!("refs/heads/{local}")) {
                git(repo, &["checkout", local, "--"])
            } else {
                git(repo, &["checkout", "-b", local, "--track", &remote_ref, "--"])
            }
            .map(|_| ());
        }
    }
    git(repo, &["checkout", ref_name, "--"]).map(|_| ())
}

pub fn create_branch(repo: &str, name: &str, from_ref: &str) -> Result<(), String> {
    let mut args = vec!["branch", name];
    if !from_ref.is_empty() {
        args.push(from_ref);
    }
    git(repo, &args).map(|_| ())
}

pub fn rename_branch(repo: &str, old_name: &str, new_name: &str) -> Result<(), String> {
    git(repo, &["branch", "-m", old_name, new_name]).map(|_| ())
}

/// `-d` (safe) by default; "not fully merged" surfaces as the error and the
/// frontend re-confirms with `force` (`-D`).
pub fn delete_branch(repo: &str, name: &str, force: bool) -> Result<(), String> {
    git(repo, &["branch", if force { "-D" } else { "-d" }, name]).map(|_| ())
}

/// Ref updates land on stderr as "<old>..<new>  branch -> origin/branch" (also
/// "* [new branch] … ->" / "- [deleted] … ->"); a quiet stderr means nothing new.
fn fetch_changed(stderr: &str) -> bool {
    stderr.lines().any(|l| l.contains("->"))
}

/// An up-to-date pull says "Already up to date." on stdout ("Already up-to-date."
/// pre-2.28); anything else means commits came in.
fn pull_updated(stdout: &str) -> bool {
    !stdout.trim_start().starts_with("Already up")
}

/// Fetch + prune all remotes. Ok(true) if any ref changed.
pub fn fetch(repo: &str) -> Result<bool, String> {
    git_full(repo, &["fetch", "--all", "--prune"], false).map(|(_, stderr)| fetch_changed(&stderr))
}

/// Fast-forward-only pull. Ok(false) when there was nothing to pull.
pub fn pull(repo: &str) -> Result<bool, String> {
    git(repo, &["pull", "--ff-only"]).map(|out| pull_updated(&out))
}

/// The push remote + refspec for `branch` from its tracking config (remote,
/// merge ref) — never split out of the upstream's short name: "origin/testing"
/// may be a local branch, and a pruned upstream ("[gone]") still names where the
/// branch belongs. Remote "." is a local upstream, which names no remote at all —
/// erroring beats quietly pushing to origin instead. Untracked → origin, same
/// name. The bool is whether the branch already tracks something.
fn push_target(branch: &str, remote: Option<&str>, merge: Option<&str>) -> Result<(String, String, bool), String> {
    let src = format!("refs/heads/{branch}");
    match (remote, merge) {
        (Some("."), Some(m)) => {
            let m = m.strip_prefix("refs/heads/").unwrap_or(m);
            Err(format!("'{branch}' tracks local branch '{m}', not a remote"))
        }
        (Some(r), Some(m)) => Ok((r.to_string(), format!("{src}:{m}"), true)),
        _ => Ok(("origin".to_string(), format!("{src}:{src}"), false)),
    }
}

/// Push local `branch` to its configured upstream (origin when it has none).
/// `set_upstream` publishes an untracked branch with `-u`; a tracked one keeps
/// its tracking. `force` uses `--force-with-lease` (safe force — refuses to
/// clobber if the remote moved unexpectedly). Always an explicit remote + full
/// refspec so the intended branch is pushed even when it isn't the current
/// checkout, and a same-named tag can't be picked instead. `_upstream` (the
/// frontend's short name) is ignored: config is the truth.
pub fn push(
    repo: &str,
    branch: &str,
    _upstream: Option<&str>,
    set_upstream: bool,
    force: bool,
) -> Result<(), String> {
    let config = |key: &str| {
        git(repo, &["config", "--get", &format!("branch.{branch}.{key}")])
            .ok()
            .map(|v| v.trim_end_matches('\n').to_string())
    };
    let (remote, merge) = (config("remote"), config("merge"));
    let (remote, refspec, tracked) = push_target(branch, remote.as_deref(), merge.as_deref())?;
    let mut args = vec!["push"];
    if set_upstream && !tracked {
        args.push("--set-upstream");
    } else if force {
        args.push("--force-with-lease");
    }
    args.push(&remote);
    args.push(&refspec);
    git(repo, &args).map(|_| ())
}

// ---- compare ----

const COMPARE_MAX_COMMITS: u32 = 300;

/// `r` as `refs/heads/<r>` when a local branch has that name: git resolves a bare
/// name to a same-named tag first. Anything else (hash, remote, tag) unchanged.
fn branch_first(repo: &str, r: &str) -> String {
    let r = r.trim();
    let full = format!("refs/heads/{r}");
    if git(repo, &["show-ref", "--verify", "--quiet", &full]).is_ok() {
        full
    } else {
        r.to_string()
    }
}

/// A ref the user typed (or picked) must name a commit, and must not be readable
/// as an option.
fn verify_ref(repo: &str, r: &str) -> Result<String, String> {
    let r = r.trim();
    if r.is_empty() || r.starts_with('-') {
        return Err(format!("not a valid ref: '{r}'"));
    }
    git(repo, &["rev-parse", "--verify", "--quiet", &format!("{r}^{{commit}}")])
        .map(|hash| hash.trim().to_string())
        .map_err(|_| format!("no commit named '{r}'"))
}

/// `git diff --name-status -z`: "M\0path\0", "R100\0old\0new\0". Renames and
/// copies report the new path.
pub fn parse_name_status_z(out: &str) -> Vec<(String, String)> {
    let mut it = out.split('\0').filter(|t| !t.is_empty());
    let mut files = Vec::new();
    while let Some(st) = it.next() {
        let two = st.starts_with('R') || st.starts_with('C');
        let Some(mut path) = it.next() else { break };
        if two {
            match it.next() {
                Some(new) => path = new,
                None => break,
            }
        }
        files.push((st[..1].to_string(), path.to_string()));
    }
    files
}

/// `git diff --numstat -z`: "add\tdel\tpath\0", or for a rename
/// "add\tdel\t\0old\0new\0". "-" counts (binary) become None. Keyed by new path.
pub fn parse_numstat_z(out: &str) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut it = out.split('\0');
    let mut map = HashMap::new();
    while let Some(tok) = it.next() {
        let mut f = tok.splitn(3, '\t');
        let (Some(a), Some(d), Some(path)) = (f.next(), f.next(), f.next()) else { continue };
        let path = if path.is_empty() {
            let _old = it.next();
            match it.next() {
                Some(new) => new,
                None => break,
            }
        } else {
            path
        };
        map.insert(path.to_string(), (a.parse().ok(), d.parse().ok()));
    }
    map
}

fn range_log(repo: &str, range: &str) -> Result<Vec<CommitInfo>, String> {
    let out = git(
        repo,
        &["log", &format!("--max-count={COMPARE_MAX_COMMITS}"), &format!("--format={LOG_FORMAT}"), range, "--"],
    )?;
    Ok(out.lines().filter_map(parse_log_line).collect())
}

pub fn compare(repo: &str, base_name: &str, head_name: &str) -> Result<Comparison, String> {
    let (base, head) = (&branch_first(repo, base_name), &branch_first(repo, head_name));
    verify_ref(repo, base)?;
    verify_ref(repo, head)?;
    // Unrelated histories have no merge base, so no PR-style diff: an empty file
    // list would read as "these commits change nothing". merge-base exits 1,
    // silently, for "none"; any other failure is an error of its own.
    if git_ok(repo, &["merge-base", base, head], true)?.trim().is_empty() {
        return Err(format!("{} and {} share no history", base_name.trim(), head_name.trim()));
    }
    let sym = format!("{base}...{head}");
    // Left = only on base (behind), right = only on head (ahead).
    let counts = git(repo, &["rev-list", "--left-right", "--count", &sym, "--"])?;
    let mut n = counts.split_whitespace().map(|x| x.parse::<u32>().unwrap_or(0));
    let (behind_total, ahead_total) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
    let ahead = range_log(repo, &format!("{base}..{head}"))?;
    let behind = range_log(repo, &format!("{head}..{base}"))?;
    let names = git(repo, &["diff", "--name-status", "-z", "--find-renames", &sym, "--"])?;
    let mut stats = parse_numstat_z(&git(repo, &["diff", "--numstat", "-z", "--find-renames", &sym, "--"])?);
    let files = parse_name_status_z(&names)
        .into_iter()
        .map(|(status, path)| {
            let (additions, deletions) = stats.remove(&path).unwrap_or((None, None));
            FileStat { status, path, additions, deletions }
        })
        .collect();
    Ok(Comparison { ahead, behind, ahead_total, behind_total, files })
}

/// One file's diff in `base...head`.
pub fn diff_range_file(repo: &str, base: &str, head: &str, path: &str) -> Result<String, String> {
    let (base, head) = (branch_first(repo, base), branch_first(repo, head));
    verify_ref(repo, &base)?;
    verify_ref(repo, &head)?;
    let sym = format!("{base}...{head}");
    let names = git(repo, &["diff", "--name-status", "-z", "-M", &sym, "--"])?;
    diff_paths(repo, &["diff", "-M", &sym], &names, path)
}

// ---- review checkpoints ----

/// Where a branch stands against a review checkpoint. `tip` is None when the
/// branch is gone. `rewritten`: the checkpoint is no longer in the branch's
/// history (rebased or force-pushed), so `new` counts from the merge base.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewState {
    pub tip: Option<String>,
    pub new: u32,
    pub rewritten: bool,
}

/// Resolve a refresh's local branches in one Git call. Include checkpoint
/// names too: a branch named like a hash takes precedence in branch_first.
/// Anything other than a direct commit uses the normal revision lookup.
fn review_tips(repo: &str, items: &[(String, String)]) -> HashMap<String, String> {
    if items.len() < 2 {
        return HashMap::new();
    }
    let mut args = vec![
        "for-each-ref".to_string(),
        "--ignore-case".to_string(),
        "--format=%(refname:lstrip=2)%00%(objectname)%00%(objecttype)".to_string(),
    ];
    for (checkpoint, branch) in items {
        args.push(format!("refs/heads/{}", branch.trim()));
        args.push(format!("refs/heads/{}", checkpoint.trim()));
    }
    let mut tips = HashMap::new();
    if let Ok(out) = git_owned(repo, &args) {
        for line in out.lines() {
            let Some((name, hash)) = line.strip_suffix("\0commit").and_then(|l| l.split_once('\0')) else {
                return HashMap::new();
            };
            // A loose ref can shadow a hash even with different casing on
            // macOS. Let Git resolve those and any lossy UTF-8 names itself.
            if name.contains(char::REPLACEMENT_CHARACTER)
                || (name.len() == hash.len() && name.bytes().all(|b| b.is_ascii_hexdigit()))
            {
                return HashMap::new();
            }
            tips.insert(name.to_string(), hash.to_string());
        }
    }
    tips
}

/// For each (checkpoint, branch): the branch tip and how far it moved past the
/// checkpoint. A checkpoint equal to the branch name reports the tip with 0 new
/// (used to start tracking a branch).
pub fn review_states(repo: &str, items: &[(String, String)]) -> Vec<ReviewState> {
    let tips = review_tips(repo, items);
    items
        .iter()
        .map(|(checkpoint, branch)| {
            let tip = if let Some(tip) = tips.get(branch.trim()) {
                if checkpoint.trim() == tip || checkpoint.trim() == branch.trim() {
                    return ReviewState { tip: Some(tip.clone()), new: 0, rewritten: false };
                }
                tip.clone()
            } else {
                let branch = branch_first(repo, branch);
                let Ok(tip) = verify_ref(repo, &branch) else {
                    return ReviewState { tip: None, new: 0, rewritten: false };
                };
                tip
            };
            let checkpoint = &branch_first(repo, checkpoint);
            if verify_ref(repo, checkpoint).is_err() {
                // The checkpoint commit is gone (garbage-collected): nothing to count from.
                return ReviewState { tip: Some(tip), new: 0, rewritten: true };
            }
            let counts = git(repo, &["rev-list", "--left-right", "--count", &format!("{}...{tip}", checkpoint.trim()), "--"])
                .unwrap_or_default();
            let mut n = counts.split_whitespace().map(|x| x.parse::<u32>().unwrap_or(0));
            let (behind, ahead) = (n.next().unwrap_or(0), n.next().unwrap_or(0));
            ReviewState { tip: Some(tip), new: ahead, rewritten: behind > 0 }
        })
        .collect()
}

/// Commits on local `branch` that its upstream doesn't have yet (newest first,
/// at most 1,000). Without a usable upstream (unpublished, or gone after a
/// prune) it's the commits no remote-tracking branch has.
pub fn outgoing_commits(repo: &str, branch: &str, upstream: Option<&str>) -> Result<Vec<String>, String> {
    let local = format!("refs/heads/{}", branch.trim());
    verify_ref(repo, &local)?;
    let mut args = vec!["rev-list", "--max-count=1000", local.as_str()];
    let not_up;
    match upstream.filter(|u| verify_ref(repo, u).is_ok()) {
        Some(u) => {
            not_up = format!("^{}", u.trim());
            args.push(&not_up);
        }
        None => args.extend(["--not", "--remotes"]),
    }
    args.push("--");
    Ok(git(repo, &args)?.lines().map(str::to_string).collect())
}

// ---- worktree management ----

/// Where a new worktree for `branch` goes: beside the repo, "<repo>-<branch>"
/// with slashes flattened ("~/code/app" + "feat/x" → "~/code/app-feat-x").
pub fn worktree_dir_for(repo: &str, branch: &str) -> Result<String, String> {
    let top = std::path::Path::new(repo);
    let name = top.file_name().ok_or("repository path has no name")?.to_string_lossy();
    let parent = top.parent().ok_or("repository path has no parent")?;
    Ok(parent.join(format!("{name}-{}", branch.replace('/', "-"))).to_string_lossy().into_owned())
}

/// Check `branch` out in a new worktree beside the repo; it is created from
/// `from` when no local branch has that name. Returns the new worktree's path.
pub fn add_worktree(repo: &str, branch: &str, from: &str) -> Result<String, String> {
    let branch = branch.trim();
    if branch.is_empty() || branch.starts_with('-') {
        return Err(format!("not a valid branch name: '{branch}'"));
    }
    git(repo, &["check-ref-format", "--branch", branch])
        .map_err(|_| format!("not a valid branch name: '{branch}'"))?;
    let dir = worktree_dir_for(repo, branch)?;
    let local = git(repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_ok();
    // A remote-only branch ("origin/feat"): let git create the tracking branch,
    // rather than a same-named branch from `from` with none of its history.
    let remote = if local {
        String::new()
    } else {
        git(repo, &["for-each-ref", "--count=1", "--format=%(refname)", &format!("refs/remotes/*/{branch}")])
            .unwrap_or_default()
            .trim()
            .to_string()
    };
    if local {
        git(repo, &["worktree", "add", &dir, branch])?;
    } else if !remote.is_empty() {
        git(repo, &["worktree", "add", "--track", "-b", branch, &dir, &remote])?;
    } else {
        verify_ref(repo, from)?;
        git(repo, &["worktree", "add", "-b", branch, &dir, from.trim()])?;
    }
    Ok(dir)
}

/// Prefix of the error `remove_worktree` returns when ignored files would go too.
pub const IGNORED_FILES: &str = "ignored files: ";

/// `git worktree remove`: git refuses a worktree with changes or untracked files,
/// and the main worktree. It silently deletes ignored files (.env, local DBs,
/// node_modules), so unless `delete_ignored`, those are listed back as an
/// `IGNORED_FILES` error for the user to confirm. Nothing is ever forced.
pub fn remove_worktree(repo: &str, path: &str, delete_ignored: bool) -> Result<(), String> {
    if !std::path::Path::new(path).is_absolute() {
        return Err(format!("not a worktree path: {path}"));
    }
    if !delete_ignored {
        // Explicit -u: status.showUntrackedFiles=no would hide ignored files too.
        // `normal` (not `all`) lists an ignored folder once, not every file in it.
        // A failed check is an error: removing on a guess could delete .env files.
        let out = git(path, &["status", "--porcelain", "-z", "--ignored", "--untracked-files=normal"])?;
        let ignored: Vec<&str> = out.split('\0').filter_map(|l| l.strip_prefix("!! ")).collect();
        if !ignored.is_empty() {
            return Err(format!("{IGNORED_FILES}{}", ignored.join(", ")));
        }
    }
    git(repo, &["worktree", "remove", path]).map(|_| ())
}

/// Forget worktrees whose directories are gone.
pub fn prune_worktrees(repo: &str) -> Result<(), String> {
    git(repo, &["worktree", "prune"]).map(|_| ())
}

/// Absolute path to the repository's common git dir — the same for a repo and all
/// its linked worktrees. Used to check a candidate worktree belongs to a given repo.
pub fn common_dir(path: &str) -> Result<String, String> {
    let out = git(path, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    Ok(out.strip_suffix('\n').unwrap_or(&out).to_string())
}

/// Validate `path` is inside a work tree and return the repo top-level path.
pub fn resolve_toplevel(path: &str) -> Result<String, String> {
    let inside = git(path, &["rev-parse", "--is-inside-work-tree"])?;
    if inside.trim() != "true" {
        return Err("not a git working tree".to_string());
    }
    // Only the newline: "repo " is a different folder from "repo".
    let top = git(path, &["rev-parse", "--show-toplevel"])?;
    Ok(top.strip_suffix('\n').unwrap_or(&top).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn track_parses_all_shapes() {
        assert_eq!(parse_upstream_track("[ahead 2, behind 1]"), (2, 1));
        assert_eq!(parse_upstream_track("[ahead 3]"), (3, 0));
        assert_eq!(parse_upstream_track("[behind 4]"), (0, 4));
        assert_eq!(parse_upstream_track(""), (0, 0));
        assert_eq!(parse_upstream_track("[gone]"), (0, 0));
    }

    #[test]
    fn ref_line_local_current() {
        let line = "*\u{0}main\u{0}origin/main\u{0}[ahead 1, behind 2]\u{0}1700000000\u{0}Fix the thing";
        let b = parse_for_each_ref_line(line, false).unwrap();
        assert_eq!(b.name, "main");
        assert!(b.is_current);
        assert!(!b.is_remote);
        assert_eq!(b.upstream.as_deref(), Some("origin/main"));
        assert_eq!((b.ahead, b.behind), (1, 2));
        assert_eq!(b.last_commit_time, 1700000000);
        assert_eq!(b.last_commit_subject, "Fix the thing");
    }

    #[test]
    fn ref_line_local_no_upstream() {
        let line = " \u{0}feature/x\u{0}\u{0}\u{0}1699999999\u{0}wip";
        let b = parse_for_each_ref_line(line, false).unwrap();
        assert_eq!(b.name, "feature/x");
        assert!(!b.is_current);
        assert_eq!(b.upstream, None);
        assert_eq!((b.ahead, b.behind), (0, 0));
    }

    #[test]
    fn ref_line_remote_and_head_skip() {
        let line = " \u{0}origin/feature/y\u{0}\u{0}\u{0}1698000000\u{0}remote work";
        let b = parse_for_each_ref_line(line, true).unwrap();
        assert!(b.is_remote);
        assert_eq!(b.name, "origin/feature/y");
        assert_eq!(b.upstream, None);
        // remote HEAD pointer is dropped
        let head = " \u{0}origin/HEAD\u{0}\u{0}\u{0}0\u{0}";
        assert!(parse_for_each_ref_line(head, true).is_none());
    }

    #[test]
    fn log_line_parses() {
        let line = "abc123\u{0}p1 p2\u{0}Merge stuff\u{0}1700000001\u{0}HEAD -> main, origin/main, tag: v1.0";
        let c = parse_log_line(line).unwrap();
        assert_eq!(c.hash, "abc123");
        assert_eq!(c.parents, vec!["p1", "p2"]);
        assert_eq!(c.subject, "Merge stuff");
        assert_eq!(c.timestamp, 1700000001);
        assert_eq!(c.refs, vec!["main", "origin/main", "tag:v1.0"]);
    }

    #[test]
    fn status_porcelain_splits_staged_and_unstaged() {
        // staged+unstaged modify, staged add, untracked, staged rename, unstaged delete
        let out = "MM src/a.rs\u{0}A  src/new.rs\u{0}?? junk.txt\u{0}R  dst.rs\u{0}src.rs\u{0} D gone.rs\u{0}";
        let s = parse_status_porcelain(out);
        assert_eq!(s.staged.len(), 3);
        assert_eq!((s.staged[0].status.as_str(), s.staged[0].path.as_str()), ("M", "src/a.rs"));
        assert_eq!((s.staged[1].status.as_str(), s.staged[1].path.as_str()), ("A", "src/new.rs"));
        assert_eq!((s.staged[2].status.as_str(), s.staged[2].path.as_str()), ("R", "dst.rs"));
        assert_eq!(s.unstaged.len(), 3);
        assert_eq!((s.unstaged[0].status.as_str(), s.unstaged[0].path.as_str()), ("M", "src/a.rs"));
        assert_eq!((s.unstaged[1].status.as_str(), s.unstaged[1].path.as_str()), ("?", "junk.txt"));
        assert_eq!((s.unstaged[2].status.as_str(), s.unstaged[2].path.as_str()), ("D", "gone.rs"));
    }

    #[test]
    fn with_paths_inserts_separator_and_literal_pathspecs() {
        // glob metacharacters must not survive as a pattern — ":(literal)" pins them
        let paths = vec!["report[1].txt".to_string(), "-weird".to_string()];
        assert_eq!(
            with_paths(&["add"], &paths),
            vec!["add", "--", ":(literal)report[1].txt", ":(literal)-weird"]
        );
        assert_eq!(with_paths(&["restore", "--staged"], &[]), vec!["restore", "--staged", "--"]);
        assert_eq!(with_paths(&["clean", "-f"], &["a*.rs".to_string()]), vec![
            "clean",
            "-f",
            "--",
            ":(literal)a*.rs"
        ]);
    }

    #[test]
    fn staged_rename_pairs_extracted() {
        // staged rename + staged copy (not paired) + a plain modify, NUL-separated
        let out = "R  dst.rs\u{0}src.rs\u{0}C  copy.rs\u{0}orig.rs\u{0}M  ok.rs\u{0}";
        assert_eq!(parse_staged_rename_pairs(out), vec![("dst.rs".to_string(), "src.rs".to_string())]);
        // a worktree-side rename is not a staged pair, but still consumes its
        // original path so the following entry is not misread
        let out = " R wt-dst.rs\u{0}wt-src.rs\u{0}M  after.rs\u{0}";
        assert!(parse_staged_rename_pairs(out).is_empty());
        assert!(parse_staged_rename_pairs("").is_empty());
    }

    #[test]
    fn log_args_terminate_refs() {
        // explicit refs: "--" keeps a path-shaped branch ("docs") from becoming a pathspec
        assert_eq!(
            log_args(&["docs".to_string()], 0, 200, ""),
            vec![
                "log",
                "--skip=0",
                "--max-count=200",
                "--date-order",
                &format!("--format={LOG_FORMAT}"),
                "docs",
                "--"
            ]
        );
        let all = log_args(&[], 10, 50, "");
        assert_eq!(&all[1..=2], ["--skip=10", "--max-count=50"]);
        assert_eq!(&all[all.len() - 6..], ["--ignore-missing", "--branches", "--remotes", "--tags", "HEAD", "--"]);
        // a query is one --grep argument, so "--output=x" can't become an option
        let q = log_args(&[], 0, 50, "--output=x");
        assert!(q.contains(&"--grep=--output=x".to_string()));
        assert!(!q.contains(&"--output=x".to_string()));
    }

    #[test]
    fn detached_head_is_kept_as_a_ref() {
        // %D emits a bare "HEAD" only when detached — the only marker the UI gets
        let line = "abc\u{0}p1\u{0}s\u{0}1700000003\u{0}HEAD, tag: v2";
        assert_eq!(parse_log_line(line).unwrap().refs, vec!["HEAD", "tag:v2"]);
        // attached HEAD is unchanged: "HEAD -> main" still collapses to "main"
        let line = "abc\u{0}p1\u{0}s\u{0}1700000003\u{0}HEAD -> main";
        assert_eq!(parse_log_line(line).unwrap().refs, vec!["main"]);
    }

    #[test]
    fn bad_timestamp_is_dropped_not_faked() {
        let line = "abc\u{0}p1\u{0}s\u{0}not-a-date\u{0}";
        assert!(parse_log_line(line).is_none());
        let line = " \u{0}main\u{0}\u{0}\u{0}\u{0}subject"; // empty committerdate
        assert!(parse_for_each_ref_line(line, false).is_none());
    }

    #[test]
    fn status_porcelain_unmerged_is_single_conflict_entry() {
        let out = "UU conflict.rs\u{0}AA both-added.rs\u{0}M  ok.rs\u{0}";
        let s = parse_status_porcelain(out);
        assert_eq!(s.staged.len(), 1); // only ok.rs — conflicts never count as staged
        assert_eq!(s.unstaged.len(), 2);
        assert_eq!((s.unstaged[0].status.as_str(), s.unstaged[0].path.as_str()), ("U", "conflict.rs"));
        assert_eq!((s.unstaged[1].status.as_str(), s.unstaged[1].path.as_str()), ("U", "both-added.rs"));
    }

    #[test]
    fn pull_and_fetch_detect_no_op() {
        assert!(!pull_updated("Already up to date.\n"));
        assert!(!pull_updated("Already up-to-date.\n")); // pre-2.28 spelling
        assert!(pull_updated("Updating 3238613..3c1620a\nFast-forward\n"));
        assert!(!fetch_changed(""));
        assert!(fetch_changed(
            "From /repo/remote\n   3238613..3c1620a  main       -> origin/main\n"
        ));
        assert!(fetch_changed(" - [deleted]         (none)     -> origin/old\n"));
    }

    #[test]
    fn push_target_follows_upstream() {
        assert_eq!(
            push_target("main", Some("origin"), Some("refs/heads/main")).unwrap(),
            ("origin".to_string(), "refs/heads/main:refs/heads/main".to_string(), true)
        );
        // differently-named upstream on a non-origin remote, incl. slashes in the branch
        assert_eq!(
            push_target("feat", Some("upstream"), Some("refs/heads/feature/x")).unwrap(),
            ("upstream".to_string(), "refs/heads/feat:refs/heads/feature/x".to_string(), true)
        );
        // no upstream (publish) → origin, same name
        assert_eq!(
            push_target("new-branch", None, None).unwrap(),
            ("origin".to_string(), "refs/heads/new-branch:refs/heads/new-branch".to_string(), false)
        );
        // upstream is a local branch (remote ".") → error, never origin
        let err = push_target("feat", Some("."), Some("refs/heads/origin/main")).unwrap_err();
        assert!(err.contains("local branch 'origin/main'"), "{err}");
    }

    #[test]
    fn status_porcelain_empty_is_clean() {
        let s = parse_status_porcelain("");
        assert!(s.staged.is_empty() && s.unstaged.is_empty());
    }

    #[test]
    fn log_line_no_refs() {
        let line = "def\u{0}\u{0}subject only\u{0}1700000002\u{0}";
        let c = parse_log_line(line).unwrap();
        assert!(c.parents.is_empty());
        assert!(c.refs.is_empty());
    }

    #[test]
    fn worktree_list_parses_records() {
        // main (on branch) + linked branch + detached + locked, blank-separated,
        // with the trailing blank line git emits after the last record.
        let out = "worktree /repo/main\nHEAD aaaa1111\nbranch refs/heads/main\n\nworktree /repo/wt-feature\nHEAD bbbb2222\nbranch refs/heads/feature/x\n\nworktree /repo/wt-detached\nHEAD cccc3333\ndetached\n\nworktree /repo/wt-locked\nHEAD dddd4444\nbranch refs/heads/wip\nlocked being tested\n\n";
        let ws = parse_worktree_list(out);
        assert_eq!(ws.len(), 4);

        assert_eq!(ws[0].path, "/repo/main");
        assert_eq!(ws[0].branch.as_deref(), Some("main"));
        assert_eq!(ws[0].head, "aaaa1111");
        assert!(ws[0].is_main);
        assert!(!ws[0].locked);

        assert_eq!(ws[1].branch.as_deref(), Some("feature/x")); // refs/heads/ stripped
        assert!(!ws[1].is_main);

        assert_eq!(ws[2].path, "/repo/wt-detached");
        assert_eq!(ws[2].branch, None); // detached HEAD
        assert_eq!(ws[2].head, "cccc3333");

        assert_eq!(ws[3].branch.as_deref(), Some("wip"));
        assert!(ws[3].locked);
    }

    /// Throwaway repo under the temp dir; `git` panics on failure.
    fn scratch_repo(name: &str) -> String {
        let dir = std::env::temp_dir().join(format!("bv-git-test-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let repo = dir.to_string_lossy().into_owned();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.email", "t@x.io"],
            &["config", "user.name", "T"],
            &["config", "commit.gpgsign", "false"],
        ] {
            git(&repo, args).unwrap();
        }
        repo
    }

    fn commit(repo: &str, file: &str, body: &str, msg: &str) {
        std::fs::write(std::path::Path::new(repo).join(file), body).unwrap();
        git(repo, &["add", "."]).unwrap();
        git(repo, &["commit", "-q", "-m", msg]).unwrap();
    }

    #[test]
    fn rail_counts_match_status_and_upstream() {
        let repo = scratch_repo("rail");
        let counts = |dirty, ahead, behind| {
            let mut expected = RepoStat { dirty, ahead, behind, status: None };
            assert_eq!(repo_stat(&repo, false).unwrap(), expected);
            expected.status = Some(get_status(&repo).unwrap());
            assert_eq!(repo_stat(&repo, true).unwrap(), expected);
        };
        counts(0, 0, 0); // unborn
        commit(&repo, "a", "1", "base");
        git(&repo, &["checkout", "-qb", "up"]).unwrap();
        commit(&repo, "b", "1", "up only");
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        git(&repo, &["branch", "--set-upstream-to=up"]).unwrap();
        git(&repo, &["config", "status.aheadBehind", "false"]).unwrap();
        counts(0, 0, 1);
        commit(&repo, "c", "1", "local only");
        counts(0, 1, 1);
        let root = std::path::Path::new(&repo);
        git(&repo, &["mv", "a", "renamed"]).unwrap();
        std::fs::write(root.join("c"), "2").unwrap();
        git(&repo, &["add", "c"]).unwrap();
        std::fs::write(root.join("c"), "3").unwrap();
        std::fs::create_dir(root.join("dir")).unwrap();
        for f in ["dir/one", "dir/two\nlines"] {
            std::fs::write(root.join(f), "x").unwrap();
        }
        counts(4, 1, 1); // rename, MM and two untracked files
        git(&repo, &["branch", "-D", "up"]).unwrap();
        counts(4, 0, 0);
        git(&repo, &["checkout", "--detach", "-q"]).unwrap();
        counts(4, 0, 0);
    }

    #[test]
    fn old_ranges_are_bounded_without_truncating_large_listings() {
        let ranges = |n| (0..n).map(|i| ((i.to_string(), "up".into()), (1, 2))).collect();
        let mut cache = ranges(RANGE_BUDGET + 1);
        remember_counts(&mut cache, ranges(2));
        assert_eq!(cache.len(), 2);
        remember_counts(&mut cache, ranges(RANGE_BUDGET + 1));
        assert_eq!(cache.len(), RANGE_BUDGET + 1);
    }

    #[test]
    fn ahead_behind_matches_track_cold_and_cached() {
        let repo = scratch_repo("ahead-behind");
        commit(&repo, "a", "1", "base");
        git(&repo, &["branch", "up"]).unwrap();
        commit(&repo, "a", "2", "main 1");
        commit(&repo, "a", "3", "main 2");
        git(&repo, &["checkout", "-q", "up"]).unwrap();
        commit(&repo, "b", "1", "up 1");
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        git(&repo, &["branch", "--set-upstream-to=up"]).unwrap(); // a local upstream

        // Ground truth: the slow %(upstream:track) path.
        let tracked = git(&repo, &["for-each-ref", &format!("--format={REF_FORMAT}"), "refs/heads/main"]).unwrap();
        let expected = parse_for_each_ref_line(tracked.trim_end(), false).unwrap();
        assert_eq!((expected.ahead, expected.behind), (2, 1));

        for pass in ["cold", "cached"] {
            let bs = get_branches(&repo, true).unwrap();
            let main = bs.iter().find(|b| b.name == "main").unwrap();
            assert_eq!((main.ahead, main.behind), (2, 1), "{pass}");
            assert_eq!(main.upstream.as_deref(), Some("up"), "{pass}");
            assert!(main.is_current, "{pass}");
            let up = bs.iter().find(|b| b.name == "up").unwrap();
            assert_eq!((up.ahead, up.behind), (0, 0), "{pass}: no upstream of its own");
        }
        // Visiting an unrelated project should not throw away this range.
        let other = scratch_repo("ahead-behind-other");
        commit(&other, "f", "1", "unrelated");
        assert_eq!(shown(&other), truth(&other));
        let id = |name| git(&repo, &["rev-parse", name]).unwrap().trim().to_owned();
        let key = (id("main"), id("up"));
        assert_eq!(lock(&AHEAD_BEHIND).get(&key), Some(&(2, 1)));
        assert_eq!(shown(&repo), truth(&repo));
    }

    /// ahead/behind of every local branch as the slow %(upstream:track) path sees it.
    fn truth(repo: &str) -> Vec<(String, u32, u32)> {
        let out = git(repo, &["for-each-ref", &format!("--format={REF_FORMAT}"), "refs/heads"]).unwrap();
        out.lines().filter_map(|l| parse_for_each_ref_line(l, false)).map(|b| (b.name, b.ahead, b.behind)).collect()
    }
    fn shown(repo: &str) -> Vec<(String, u32, u32)> {
        get_branches(repo, false).unwrap().into_iter().map(|b| (b.name, b.ahead, b.behind)).collect()
    }

    #[test]
    fn ahead_behind_bulk_single_and_shallow_paths_match_track() {
        // A single test: the cache is process-wide.
        let repo = scratch_repo("ab-paths");
        commit(&repo, "a", "1", "base");
        git(&repo, &["branch", "up"]).unwrap();
        commit(&repo, "a", "2", "main 1");
        for i in 0..12 {
            let start = if i == 0 { "up" } else { "main" };
            git(&repo, &["branch", &format!("b{i}"), start]).unwrap();
            git(&repo, &["branch", "--set-upstream-to=up", &format!("b{i}")]).unwrap();
        }
        assert_eq!(shown(&repo), truth(&repo), "identical tips and repeated ranges");
        // Give each branch a distinct range to exercise the bulk path.
        for i in 0..12 {
            commit(&repo, "a", &format!("v{i}"), "advance");
            git(&repo, &["branch", "-f", &format!("b{i}"), "main"]).unwrap();
        }
        assert_eq!(shown(&repo), truth(&repo), "cold: bulk path");
        assert_eq!(shown(&repo), truth(&repo), "warm: all cached");
        git(&repo, &["checkout", "-q", "b3"]).unwrap();
        commit(&repo, "c", "1", "b3 moves");
        git(&repo, &["checkout", "-q", "up"]).unwrap();
        commit(&repo, "d", "1", "upstream moves"); // every pair changes...
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        assert_eq!(shown(&repo), truth(&repo), "after upstream moved: bulk again");
        git(&repo, &["checkout", "-q", "b5"]).unwrap();
        commit(&repo, "e", "1", "b5 moves"); // ...but here only one does
        assert_eq!(shown(&repo), truth(&repo), "one moved: per-pair path");

        // Shallow clone: the same commit pair has different counts there (2/3 in
        // full, 1/1 at depth 1), so a pair cached from the full repo must not be used.
        git(&repo, &["checkout", "-q", "-b", "deep", "up"]).unwrap();
        commit(&repo, "g", "1", "deep 1");
        commit(&repo, "g", "2", "deep 2");
        git(&repo, &["checkout", "-q", "-b", "deepup", "up"]).unwrap();
        for i in 1..=3 {
            commit(&repo, "h", &i.to_string(), "deepup");
        }
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        git(&repo, &["branch", "--set-upstream-to=deepup", "deep"]).unwrap();
        assert!(shown(&repo).contains(&("deep".into(), 2, 3)), "full repo caches 2/3");
        let shallow = std::env::temp_dir().join("bv-git-test-ab-shallow");
        let _ = std::fs::remove_dir_all(&shallow);
        let url = format!("file://{repo}");
        let sh = shallow.to_string_lossy().into_owned();
        Command::new("git").args(["clone", "-q", "--depth", "1", "--no-single-branch", &url, &sh]).output().unwrap();
        git(&sh, &["branch", "-q", "--track", "deep", "origin/deep"]).unwrap();
        git(&sh, &["branch", "--set-upstream-to=origin/deepup", "deep"]).unwrap();
        assert!(is_shallow(&sh));
        assert!(truth(&sh).contains(&("deep".into(), 1, 1)), "depth 1 sees one commit each side");
        assert_eq!(shown(&sh), truth(&sh), "shallow");
        git(&sh, &["fetch", "-q", "--unshallow"]).unwrap();
        assert_eq!(shown(&sh), truth(&sh), "after unshallow");
    }

    #[test]
    fn only_a_newer_request_kills_other_searches() {
        let sleeper = || Command::new("sleep").arg("30").spawn().unwrap();
        let a = &search_key("t", &[], "query a");
        let b = &search_key("t", &[], "query b");
        let c = &search_key("t", &["main".into()], "query a");
        assert_ne!(a, b);
        let base = 1u64 << 50; // above any real sequence
        claim(a, base + 10);
        let pid = {
            let child = sleeper();
            let pid = child.id();
            lock(&SEARCHES).running.push((a.to_string(), child));
            pid
        };
        let running = |pid: u32| lock(&SEARCHES).running.iter().any(|(_, c)| c.id() == pid);
        claim(b, base + 5);
        assert!(running(pid), "an older request for another query kills nothing");
        claim(a, base + 12);
        assert!(running(pid), "a newer request for the same query keeps it");
        claim(c, base + 20);
        assert!(!running(pid), "the same text on another branch supersedes the search");
        // and it was reaped: no such process any more
        let alive = Command::new("kill").args(["-0", &pid.to_string()]).status().unwrap().success();
        assert!(!alive, "killed search was reaped");
    }

    #[test]
    fn noisy_stderr_does_not_stall_a_diff() {
        let repo = scratch_repo("noisy-stderr");
        commit(&repo, "f", "1\n", "one");
        std::fs::write(std::path::Path::new(&repo).join("f"), "2\n").unwrap();
        // An external diff that writes far more than a pipe holds to stderr first.
        let tool = std::path::Path::new(&repo).join(".git/noisy-diff.sh");
        std::fs::write(&tool, "#!/bin/sh\nhead -c 1000000 /dev/zero | tr '\\0' x >&2\necho changed\n").unwrap();
        Command::new("chmod").arg("+x").arg(&tool).output().unwrap();
        git(&repo, &["config", "diff.external", &tool.to_string_lossy()]).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let r = repo.clone();
        std::thread::spawn(move || tx.send(diff_file(&r, "f", false, false)));
        let out = rx.recv_timeout(std::time::Duration::from_secs(20)).expect("diff stalled");
        assert!(out.unwrap().contains("changed"));
    }

    #[test]
    fn diffs_are_capped_and_marked() {
        let repo = scratch_repo("capped-diff");
        commit(&repo, "small", "x\n", "small");
        let big: String = (0..5000).map(|i| format!("line {i}\n")).collect();
        commit(&repo, "big", &big, "big");
        let hash = git(&repo, &["rev-parse", "HEAD"]).unwrap();

        let d = diff_commit_file(&repo, hash.trim(), "big").unwrap();
        assert_eq!(d.lines().count(), DIFF_MAX_LINES + 1);
        assert_eq!(d.lines().last(), Some(DIFF_TRUNCATED));

        let first = git(&repo, &["rev-list", "--max-parents=0", "HEAD"]).unwrap();
        let small = diff_commit_file(&repo, first.trim(), "small").unwrap();
        assert!(small.contains("+x") && !small.contains(DIFF_TRUNCATED));

        // One minified line: the byte cap, not the line cap, has to stop it.
        std::fs::write(std::path::Path::new(&repo).join("min.js"), "a".repeat(2 << 20)).unwrap();
        let d = diff_file(&repo, "min.js", false, true).unwrap();
        assert!(d.len() < (DIFF_MAX_BYTES as usize) + 100 && d.ends_with(DIFF_TRUNCATED));
    }

    #[test]
    fn commit_detail_is_one_show() {
        let repo = scratch_repo("detail");
        commit(&repo, "f.txt", "1", "subject line\n\nbody text");
        let hash = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        let d = get_commit(&repo, hash.trim()).unwrap();
        assert_eq!(d.commit.subject, "subject line");
        assert_eq!(d.body, "body text");
        assert_eq!((d.author_name.as_str(), d.author_email.as_str()), ("T", "t@x.io"));
        assert_eq!(d.files.len(), 1);
        assert_eq!((d.files[0].status.as_str(), d.files[0].path.as_str()), ("A", "f.txt"));
    }

    #[test]
    fn worktree_list_handles_no_trailing_blank() {
        let out = "worktree /repo/only\nHEAD abcd\nbranch refs/heads/main";
        let ws = parse_worktree_list(out);
        assert_eq!(ws.len(), 1);
        assert!(ws[0].is_main);
    }

    #[test]
    fn stage_unstage_many_paths_via_stdin() {
        let repo = scratch_repo("stdin-paths");
        commit(&repo, "old.txt", "x", "base");
        commit(&repo, "a*.txt", "x", "glob-looking name");
        git(&repo, &["mv", "old.txt", "new.txt"]).unwrap(); // staged rename
        // ~1.6 MB of pathspecs: past macOS's argv limit, so argv would fail with E2BIG.
        let dir = std::path::Path::new(&repo);
        let mut paths: Vec<String> = (0..16_000).map(|i| format!("{:0>90}.txt", i)).collect();
        for p in &paths {
            std::fs::write(dir.join(p), "").unwrap();
        }
        std::fs::write(dir.join("a*.txt"), "y").unwrap();
        paths.push("a*.txt".into());

        stage(&repo, &paths).unwrap();
        assert_eq!(get_status(&repo).unwrap().staged.len(), 16_000 + 2); // + rename + a*

        paths.push("new.txt".into());
        unstage(&repo, &paths).unwrap();
        let st = get_status(&repo).unwrap();
        assert!(st.staged.is_empty(), "left staged: {:?}", st.staged.iter().take(3).map(|f| &f.path).collect::<Vec<_>>());
    }

    #[test]
    fn commit_uses_stdin_message_and_reports_failures() {
        let repo = scratch_repo("commit");
        commit(&repo, "a", "1", "base");
        assert!(super::commit(&repo, "  \n").unwrap_err().contains("empty"));
        // Nothing staged: git reports it on stdout, which must reach the user.
        assert!(super::commit(&repo, "msg").unwrap_err().contains("nothing"));

        std::fs::write(std::path::Path::new(&repo).join("a"), "2").unwrap();
        stage(&repo, &["a".into()]).unwrap();
        let msg = "subject with \"quotes\" and -dashes\n\nbody line";
        let hash = super::commit(&repo, msg).unwrap();
        assert_eq!(git(&repo, &["rev-parse", "--short", "HEAD"]).unwrap().trim(), hash);
        assert_eq!(git(&repo, &["log", "-1", "--format=%B"]).unwrap().trim(), msg);

        // A failing pre-commit hook's stdout is the error text.
        let hook = std::path::Path::new(&repo).join(".git/hooks/pre-commit");
        std::fs::write(&hook, "#!/bin/sh\necho lint failed: a\nexit 1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        std::fs::write(std::path::Path::new(&repo).join("a"), "3").unwrap();
        stage(&repo, &["a".into()]).unwrap();
        assert!(super::commit(&repo, "blocked").unwrap_err().contains("lint failed: a"));
    }

    #[test]
    fn push_head_publishes_then_follows_upstream() {
        let remote = scratch_repo("push-remote");
        git(&remote, &["config", "receive.denyCurrentBranch", "ignore"]).unwrap();
        let repo = scratch_repo("push-local");
        commit(&repo, "a", "1", "base");
        git(&repo, &["remote", "add", "origin", &remote]).unwrap();
        git(&repo, &["checkout", "-q", "-b", "feat/x"]).unwrap();
        push_head(&repo).unwrap(); // no upstream yet → publish with -u
        assert_eq!(git(&repo, &["rev-parse", "--abbrev-ref", "@{u}"]).unwrap().trim(), "origin/feat/x");
        commit(&repo, "a", "2", "next");
        push_head(&repo).unwrap();
        let head = git(&repo, &["rev-parse", "HEAD"]).unwrap();
        assert_eq!(git(&remote, &["rev-parse", "feat/x"]).unwrap(), head);
        git(&repo, &["checkout", "-q", "--detach"]).unwrap();
        assert!(push_head(&repo).unwrap_err().contains("detached"));
    }

    #[test]
    fn compare_of_unrelated_histories_is_an_error() {
        let repo = scratch_repo("compare-unrelated");
        commit(&repo, "a", "1", "base");
        git(&repo, &["checkout", "-q", "--orphan", "other"]).unwrap();
        commit(&repo, "b", "1", "other root");
        let err = compare(&repo, "main", "other").unwrap_err();
        assert_eq!(err, "main and other share no history");
    }

    #[test]
    fn unstage_works_before_the_first_commit() {
        let repo = scratch_repo("unstage-unborn");
        let dir = std::path::Path::new(&repo);
        for f in ["a", "b", "c[1]"] {
            std::fs::write(dir.join(f), "1").unwrap();
        }
        stage(&repo, &["a".into(), "b".into(), "c[1]".into()]).unwrap();
        std::fs::write(dir.join("a"), "2").unwrap(); // staged and then edited again
        unstage(&repo, &["a".into(), "c[1]".into()]).unwrap();
        let st = get_status(&repo).unwrap();
        assert_eq!(st.staged.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["b"]);
        assert_eq!(std::fs::read_to_string(dir.join("a")).unwrap(), "2", "worktree untouched");
    }

    #[test]
    fn unstaging_a_copy_keeps_the_sources_own_changes() {
        let repo = scratch_repo("unstage-copy");
        let body: String = (1..=30).map(|i| format!("{i}\n")).collect();
        commit(&repo, "src.txt", &body, "base");
        git(&repo, &["config", "status.renames", "copies"]).unwrap();
        let dir = std::path::Path::new(&repo);
        std::fs::write(dir.join("copy.txt"), &body).unwrap();
        std::fs::write(dir.join("src.txt"), format!("{body}edit\n")).unwrap();
        stage(&repo, &["copy.txt".into(), "src.txt".into()]).unwrap();
        let staged = || -> Vec<(String, String)> {
            get_status(&repo).unwrap().staged.into_iter().map(|f| (f.status, f.path)).collect()
        };
        assert_eq!(staged(), [("C".into(), "copy.txt".into()), ("M".into(), "src.txt".into())]);
        unstage(&repo, &["copy.txt".into()]).unwrap();
        assert_eq!(staged(), [("M".to_string(), "src.txt".to_string())]);
    }

    #[test]
    fn worktree_remove_preflight_ignores_untracked_config_and_fails_closed() {
        let repo = scratch_repo("wt-preflight");
        commit(&repo, ".gitignore", ".env\n", "base");
        let wt = worktree_dir_for(&repo, "side").unwrap();
        let _ = std::fs::remove_dir_all(&wt);
        git(&repo, &["worktree", "add", "-q", "-b", "side", &wt]).unwrap();
        git(&repo, &["config", "status.showUntrackedFiles", "no"]).unwrap();
        std::fs::write(std::path::Path::new(&wt).join(".env"), "secret").unwrap();
        let err = remove_worktree(&repo, &wt, false).unwrap_err();
        assert_eq!(err, format!("{IGNORED_FILES}.env"));
        assert!(std::path::Path::new(&wt).join(".env").exists());
        // A preflight that can't run is an error, not "nothing ignored".
        let plain = std::env::temp_dir().join("bv-git-test-wt-preflight-plain");
        std::fs::create_dir_all(&plain).unwrap();
        let err = remove_worktree(&repo, &plain.to_string_lossy(), false).unwrap_err();
        assert!(err.contains("not a git repository"), "{err}");
        remove_worktree(&repo, &wt, true).unwrap();
    }

    #[test]
    fn discard_refuses_a_file_that_became_a_folder() {
        let repo = scratch_repo("discard-dir");
        commit(&repo, "config", "cfg", "base");
        commit(&repo, ".gitignore", "*.log\n", "ignore logs");
        let dir = std::path::Path::new(&repo).join("config");
        std::fs::remove_file(&dir).unwrap();
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("local.txt"), "keep").unwrap();
        std::fs::write(dir.join("a.log"), "keep").unwrap();
        let err = discard(&repo, &["config".into()], false).unwrap_err();
        assert!(err.contains("folder"), "{err}");
        assert!(dir.join("local.txt").exists() && dir.join("a.log").exists());
        // An ordinary deleted file still restores.
        std::fs::remove_file(std::path::Path::new(&repo).join(".gitignore")).unwrap();
        discard(&repo, &[".gitignore".into()], false).unwrap();
        assert!(std::path::Path::new(&repo).join(".gitignore").is_file());
    }

    #[test]
    fn only_complete_single_tip_chains_can_skip_date_order() {
        let refs = ["origin/feature".into()];
        assert!(can_try_linear(&refs, 0, ""));
        assert!(!can_try_linear(&refs, 1, ""));
        assert!(!can_try_linear(&refs, 0, "query"));
        assert!(!can_try_linear(&[], 0, ""));
        assert!(!can_try_linear(&["a".into(), "b".into()], 0, ""));
        for name in ["--all", "a..b", "a...b", "^base", "merge^@", "main~2"] {
            assert!(!can_try_linear(&[name.into()], 0, ""));
        }
        let page = "a\0b\0child\x001\0main\nb\0c\0parent\x002\0tag: v1";
        let rows = linear_page(page, 2).unwrap();
        assert_eq!(rows[1].refs, ["tag:v1"]);
        assert!(linear_page(page, 3).is_none());
        assert!(linear_page(&page.replace("c\0parent", "\0parent"), 3).is_some());
        assert!(linear_page(&page.replace("child", "child\nextra"), 2).is_none());
        assert!(linear_page(&page.replace("b\0child", "x\0child"), 2).is_none());
        assert!(linear_page(&page.replace("b\0child", "b c\0child"), 2).is_none());
    }

    #[test]
    fn history_hint_reads_fresh_commits_and_falls_back_after_a_merge() {
        let repo = scratch_repo("linear-log");
        let refs = ["main".to_string()];
        let read = |hint| get_log(&repo, &refs, 0, 3, "", 0, hint).unwrap();
        commit(&repo, "a", "1", "one");
        git(&repo, &["branch", "side"]).unwrap();
        commit(&repo, "a", "2", "two");
        commit(&repo, "a", "3", "three");
        assert_eq!(read(true)[0].subject, "three");
        commit(&repo, "a", "4", "four");
        assert_eq!(read(true)[0].subject, "four");
        git(&repo, &["checkout", "-q", "side"]).unwrap();
        commit(&repo, "b", "1", "side");
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        git(&repo, &["merge", "-q", "--no-edit", "side"]).unwrap();
        assert_eq!(format!("{:?}", read(true)), format!("{:?}", read(false)));
    }

    #[test]
    fn default_log_includes_a_detached_head() {
        let repo = scratch_repo("detached-log");
        assert!(get_log(&repo, &[], 0, 50, "", 0, false).unwrap().is_empty(), "unborn HEAD is no error");
        commit(&repo, "a", "1", "base");
        git(&repo, &["checkout", "-q", "--detach"]).unwrap();
        commit(&repo, "a", "2", "detached only");
        let subjects = |refs: &[String]| -> Vec<String> {
            get_log(&repo, refs, 0, 50, "", 0, false).unwrap().into_iter().map(|c| c.subject).collect()
        };
        assert_eq!(subjects(&[]), ["detached only", "base"]);
        assert_eq!(subjects(&["main".to_string()]), ["base"], "explicit refs unchanged");
    }

    #[test]
    fn repo_path_keeps_trailing_whitespace() {
        let repo = scratch_repo("trailing-space ");
        commit(&repo, "a", "1", "base");
        let top = resolve_toplevel(&repo).unwrap();
        assert!(top.ends_with("bv-git-test-trailing-space "), "{top:?}");
        assert!(common_dir(&top).unwrap().ends_with("bv-git-test-trailing-space /.git"));
    }

    #[test]
    fn quoted_paths_come_back_raw() {
        let repo = scratch_repo("quoted-paths");
        let names = ["a\"b.txt", "café.txt", "tab\tx.txt", "back\\slash.txt"];
        for n in names {
            std::fs::write(std::path::Path::new(&repo).join(n), "x\n").unwrap();
        }
        git(&repo, &["add", "."]).unwrap();
        git(&repo, &["commit", "-q", "-m", "odd names\n\nbody"]).unwrap();
        let d = get_commit(&repo, "HEAD").unwrap();
        assert_eq!(d.body, "body");
        let mut got: Vec<_> = d.files.iter().map(|f| (f.status.as_str(), f.path.as_str())).collect();
        got.sort();
        let mut want: Vec<_> = names.iter().map(|n| ("A", *n)).collect();
        want.sort();
        assert_eq!(got, want);
        for n in names {
            assert!(diff_commit_file(&repo, "HEAD", n).unwrap().contains("+x"), "{n}");
        }
        // An empty commit lists no files rather than failing to parse.
        git(&repo, &["commit", "-q", "--allow-empty", "-m", "empty"]).unwrap();
        assert!(get_commit(&repo, "HEAD").unwrap().files.is_empty());
    }

    #[test]
    fn renamed_file_diffs_pair_old_and_new_path() {
        let repo = scratch_repo("rename-diff");
        let body: String = (1..=20).map(|i| format!("{i}\n")).collect();
        commit(&repo, "old.txt", &body, "base");
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        git(&repo, &["mv", "old.txt", "new.txt"]).unwrap();
        let is_rename = |d: String| d.contains("rename from old.txt") && !d.contains("new file mode");
        assert!(is_rename(diff_file(&repo, "new.txt", true, false).unwrap()), "staged");
        git(&repo, &["commit", "-q", "-m", "move"]).unwrap();
        assert!(is_rename(diff_commit_file(&repo, "HEAD", "new.txt").unwrap()), "commit");
        assert!(is_rename(diff_range_file(&repo, &base, "main", "new.txt").unwrap()), "range");
    }

    #[test]
    fn same_named_tag_does_not_shadow_a_branch() {
        let repo = scratch_repo("tag-shadow");
        commit(&repo, "a", "1\n", "base");
        git(&repo, &["tag", "main"]).unwrap();
        git(&repo, &["tag", "feat"]).unwrap();
        git(&repo, &["checkout", "-q", "-b", "feat"]).unwrap();
        git(&repo, &["branch", "--set-upstream-to=refs/heads/main"]).unwrap();
        commit(&repo, "a", "2\n", "feat 1");
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        commit(&repo, "b", "m\n", "main moved");

        let bs = get_branches(&repo, false).unwrap();
        let names: Vec<_> = bs.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["feat", "main"]);
        assert_eq!(bs[0].upstream.as_deref(), Some("main"));
        let c = compare(&repo, "main", "feat").unwrap();
        assert_eq!((c.ahead_total, c.behind_total), (1, 1));
        assert!(diff_range_file(&repo, "main", "feat", "a").unwrap().contains("+2"));
        let tip = git(&repo, &["rev-parse", "refs/heads/feat"]).unwrap().trim().to_string();
        assert_eq!(review_states(&repo, &[("feat".into(), "feat".into())])[0].tip, Some(tip));
    }

    #[test]
    fn checkout_remote_branch_tracks_exactly_that_remote() {
        let repo = scratch_repo("checkout-remote");
        commit(&repo, "a", "1", "base");
        for r in ["origin", "team", "my/fork"] {
            git(&repo, &["remote", "add", r, "/nonexistent"]).unwrap();
        }
        git(&repo, &["update-ref", "refs/remotes/origin/topic", "HEAD"]).unwrap();
        commit(&repo, "a", "2", "team work");
        git(&repo, &["update-ref", "refs/remotes/team/topic", "HEAD"]).unwrap();
        git(&repo, &["update-ref", "refs/remotes/my/fork/feat/x", "HEAD"]).unwrap();
        git(&repo, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();
        git(&repo, &["config", "checkout.defaultRemote", "origin"]).unwrap();
        let at = |r: &str| git(&repo, &["rev-parse", "--abbrev-ref", r]).unwrap().trim().to_string();

        checkout(&repo, "team/topic").unwrap();
        assert_eq!((at("HEAD"), at("@{u}")), ("topic".into(), "team/topic".into()));
        assert_eq!(at("HEAD^{commit}") , at("team/topic^{commit}"));
        // A local branch of that name exists: switch to it, tracking untouched.
        checkout(&repo, "main").unwrap();
        checkout(&repo, "origin/topic").unwrap();
        assert_eq!((at("HEAD"), at("@{u}")), ("topic".into(), "team/topic".into()));
        // A remote whose name has a slash.
        checkout(&repo, "my/fork/feat/x").unwrap();
        assert_eq!((at("HEAD"), at("@{u}")), ("feat/x".into(), "my/fork/feat/x".into()));
        // Plain local branches still check out as before.
        checkout(&repo, "main").unwrap();
        assert_eq!(at("HEAD"), "main");
    }

    #[test]
    fn push_follows_configured_upstream_not_its_short_name() {
        let origin = scratch_repo("push-cfg-origin");
        let team = scratch_repo("push-cfg-team");
        let repo = scratch_repo("push-cfg-local");
        commit(&repo, "a", "1", "base");
        git(&repo, &["remote", "add", "origin", &origin]).unwrap();
        git(&repo, &["remote", "add", "team", &team]).unwrap();
        let on = |r: &str, refname: &str| git(r, &["rev-parse", "--verify", "-q", refname]).ok();

        // A local upstream whose name looks remote: "origin/testing" is a branch here.
        git(&repo, &["branch", "origin/testing"]).unwrap();
        git(&repo, &["checkout", "-q", "-b", "f2"]).unwrap();
        git(&repo, &["branch", "--set-upstream-to=refs/heads/origin/testing"]).unwrap();
        assert!(push(&repo, "f2", Some("origin/testing"), false, false).unwrap_err().contains("local branch"));
        assert!(push_head(&repo).is_err());
        assert_eq!(on(&origin, "refs/heads/testing"), None, "nothing pushed to origin");

        // Upstream deleted on its remote and pruned: push recreates it there.
        git(&repo, &["checkout", "-q", "-b", "topic", "main"]).unwrap();
        git(&repo, &["push", "-q", "-u", "team", "topic:review/topic"]).unwrap();
        git(&repo, &["push", "-q", "team", ":review/topic"]).unwrap();
        git(&repo, &["fetch", "-q", "--prune", "team"]).unwrap();
        commit(&repo, "a", "2", "more");
        push_head(&repo).unwrap();
        assert_eq!(on(&team, "refs/heads/review/topic"), on(&repo, "HEAD"));
        assert_eq!(on(&origin, "refs/heads/topic"), None, "not published to origin");
        assert_eq!(git(&repo, &["config", "branch.topic.merge"]).unwrap().trim(), "refs/heads/review/topic");
        assert_eq!(git(&repo, &["config", "branch.topic.remote"]).unwrap().trim(), "team");
    }
    #[test]
    fn name_status_and_numstat_z_parse_renames_and_binaries() {
        let ns = "M\0a.rs\0R087\0old/x.rs\0new/x.rs\0A\0bin.png\0D\0gone.rs\0";
        assert_eq!(
            parse_name_status_z(ns),
            vec![
                ("M".into(), "a.rs".into()),
                ("R".into(), "new/x.rs".into()),
                ("A".into(), "bin.png".into()),
                ("D".into(), "gone.rs".into()),
            ]
        );
        let num = parse_numstat_z("3\t1\ta.rs\x002\t2\t\0old/x.rs\0new/x.rs\0-\t-\tbin.png\0");
        assert_eq!(num["a.rs"], (Some(3), Some(1)));
        assert_eq!(num["new/x.rs"], (Some(2), Some(2)));
        assert_eq!(num["bin.png"], (None, None));
        assert!(!num.contains_key("old/x.rs"));
    }

    #[test]
    fn compare_matches_a_pull_request_view() {
        let repo = scratch_repo("compare");
        commit(&repo, "a", "1\n", "base");
        git(&repo, &["checkout", "-q", "-b", "feat"]).unwrap();
        commit(&repo, "a", "1\n2\n", "feat 1");
        commit(&repo, "b", "x\n", "feat 2");
        git(&repo, &["checkout", "-q", "main"]).unwrap();
        commit(&repo, "c", "m\n", "main moved");

        let c = compare(&repo, "main", "feat").unwrap();
        assert_eq!((c.ahead_total, c.behind_total), (2, 1));
        assert_eq!(c.ahead.iter().map(|x| x.subject.as_str()).collect::<Vec<_>>(), ["feat 2", "feat 1"]);
        assert_eq!(c.behind[0].subject, "main moved");
        // Three-dot: main's own change to "c" is not part of feat's diff.
        let mut files = c.files.clone();
        files.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(
            files,
            vec![
                FileStat { status: "M".into(), path: "a".into(), additions: Some(1), deletions: Some(0) },
                FileStat { status: "A".into(), path: "b".into(), additions: Some(1), deletions: Some(0) },
            ]
        );
        assert!(diff_range_file(&repo, "main", "feat", "a").unwrap().contains("+2"));
        assert!(compare(&repo, "main", "--output=/tmp/x").unwrap_err().contains("not a valid ref"));
        assert!(compare(&repo, "main", "nope").unwrap_err().contains("no commit named"));
    }
    #[test]
    fn worktrees_add_existing_or_new_branch_and_remove_only_clean() {
        let repo = scratch_repo("wt-manage");
        commit(&repo, "a", "1", "base");
        git(&repo, &["branch", "existing"]).unwrap();
        for b in ["existing", "feat/new"] {
            let _ = std::fs::remove_dir_all(worktree_dir_for(&repo, b).unwrap());
        }
        let dir = add_worktree(&repo, "existing", "").unwrap();
        assert!(dir.ends_with("bv-git-test-wt-manage-existing"), "{dir}");
        let made = add_worktree(&repo, "feat/new", "main").unwrap();
        assert!(made.ends_with("bv-git-test-wt-manage-feat-new"), "{made}");
        let ws = get_worktrees(&repo).unwrap();
        assert_eq!(ws.iter().filter_map(|w| w.branch.as_deref()).collect::<Vec<_>>(), ["main", "existing", "feat/new"]);
        assert!(add_worktree(&repo, "--force", "main").is_err());
        // Remote-only branch: tracks the remote instead of branching from `from`.
        // The repo is its own "origin": fetch a branch, then delete the local copy.
        git(&repo, &["branch", "feat/remote", "existing"]).unwrap();
        git(&repo, &["remote", "add", "origin", &repo]).unwrap();
        git(&repo, &["fetch", "-q", "origin"]).unwrap();
        git(&repo, &["branch", "-D", "feat/remote"]).unwrap();
        commit(&repo, "a", "2", "main moves");
        let _ = std::fs::remove_dir_all(worktree_dir_for(&repo, "feat/remote").unwrap());
        let tracked = add_worktree(&repo, "feat/remote", "main").unwrap();
        assert_eq!(
            git(&repo, &["rev-parse", "feat/remote"]).unwrap(),
            git(&repo, &["rev-parse", "existing"]).unwrap()
        );
        assert_eq!(git(&tracked, &["rev-parse", "--abbrev-ref", "@{u}"]).unwrap().trim(), "origin/feat/remote");
        remove_worktree(&repo, &tracked, true).unwrap();
        assert!(add_worktree(&repo, "bad..name", "main").is_err());

        std::fs::write(std::path::Path::new(&made).join("junk"), "x").unwrap();
        let metadata = worktree_metadata(&repo).unwrap();
        let full = get_worktrees(&repo).unwrap();
        assert_eq!(metadata.len(), full.len());
        for (m, w) in metadata.iter().zip(&full) {
            assert_eq!((&m.path, &m.branch, &m.head), (&w.path, &w.branch, &w.head));
            assert_eq!(w.dirty, w.branch.as_deref() == Some("feat/new"));
        }
        assert!(full.iter().any(|w| w.dirty));
        assert!(remove_worktree(&repo, &made, true).is_err(), "a worktree with untracked files must not be removed");
        std::fs::remove_file(std::path::Path::new(&made).join("junk")).unwrap();
        // Ignored files are listed back unless deleting them was confirmed.
        std::fs::write(std::path::Path::new(&made).join(".git-info-exclude-me"), "x").unwrap();
        let exclude = git(&made, &["rev-parse", "--git-path", "info/exclude"]).unwrap();
        let exclude = std::path::Path::new(&made).join(exclude.trim());
        std::fs::create_dir_all(exclude.parent().unwrap()).unwrap();
        std::fs::write(&exclude, ".git-info-exclude-me\n").unwrap();
        let err = remove_worktree(&repo, &made, false).unwrap_err();
        assert_eq!(err, format!("{IGNORED_FILES}.git-info-exclude-me"));
        remove_worktree(&repo, &made, true).unwrap();
        assert!(remove_worktree(&repo, &repo, true).is_err(), "main worktree");
        std::fs::remove_dir_all(&dir).unwrap();
        prune_worktrees(&repo).unwrap();
        assert_eq!(get_worktrees(&repo).unwrap().len(), 1);
    }
    #[test]
    fn review_states_track_new_commits_and_rewrites() {
        let repo = scratch_repo("reviews");
        commit(&repo, "a", "1", "base");
        git(&repo, &["checkout", "-q", "-b", "feat"]).unwrap();
        commit(&repo, "a", "2", "reviewed");
        let seen = git(&repo, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        let start = review_states(&repo, &[("feat".into(), "feat".into())]);
        assert_eq!(start, vec![ReviewState { tip: Some(seen.clone()), new: 0, rewritten: false }]);

        commit(&repo, "a", "3", "new 1");
        commit(&repo, "a", "4", "new 2");
        let st = &review_states(&repo, &[(seen.clone(), "feat".into())])[0];
        assert_eq!((st.new, st.rewritten), (2, false));

        // Rewrite: drop "reviewed" from the branch's history.
        git(&repo, &["reset", "-q", "--hard", "main"]).unwrap();
        commit(&repo, "a", "5", "rewritten");
        let st = &review_states(&repo, &[(seen.clone(), "feat".into())])[0];
        assert_eq!((st.new, st.rewritten), (1, true));

        let gone = &review_states(&repo, &[(seen, "deleted-branch".into())])[0];
        assert_eq!(gone.tip, None);
    }

    #[test]
    fn review_batch_matches_individual_lookups() {
        let repo = scratch_repo("review-batch");
        commit(&repo, "a", "1", "base");
        let base = git(&repo, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        git(&repo, &["branch", "topic/a"]).unwrap();
        git(&repo, &["tag", "main"]).unwrap();
        commit(&repo, "a", "2", "new");
        let tip = git(&repo, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        let items = vec![
            (tip.clone(), "main".to_string()),
            (base.clone(), "topic/a".into()),
            (base.clone(), "main".into()),
            (tip.clone(), "topic/a".into()),
            (base.clone(), "gone".into()),
            ("missing".into(), "main".into()),
            ("main".into(), "main".into()),
            (base.clone(), tip.clone()),
        ];
        let check = || {
            let expected: Vec<_> = items.iter().map(|i| review_states(&repo, std::slice::from_ref(i)).remove(0)).collect();
            assert_eq!(review_states(&repo, &items), expected);
        };
        assert_eq!(review_tips(&repo, &items).get("main"), Some(&tip));
        check();
        // Even a full object id may be the name of a different local branch.
        git(&repo, &["branch", &tip, "topic/a"]).unwrap();
        check();
        git(&repo, &["branch", "-D", &tip]).unwrap();
        git(&repo, &["branch", &tip.to_ascii_uppercase(), "topic/a"]).unwrap();
        check();
    }

    #[test]
    fn outgoing_commits_lists_what_upstream_lacks() {
        let repo = scratch_repo("outgoing");
        commit(&repo, "a", "1", "base");
        git(&repo, &["branch", "up"]).unwrap();
        commit(&repo, "a", "2", "local 1");
        commit(&repo, "a", "3", "local 2");
        let out = outgoing_commits(&repo, "main", Some("up")).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0], git(&repo, &["rev-parse", "HEAD"]).unwrap().trim());
        // In sync: nothing outgoing.
        assert!(outgoing_commits(&repo, "up", Some("up")).unwrap().is_empty());
        // No usable upstream and no remotes: every commit is local-only.
        assert_eq!(outgoing_commits(&repo, "main", Some("gone/main")).unwrap().len(), 3);
        // A tag with the branch's name doesn't hijack the lookup.
        git(&repo, &["tag", "up", "HEAD"]).unwrap();
        assert!(outgoing_commits(&repo, "up", Some("refs/heads/up")).unwrap().is_empty());
        assert!(outgoing_commits(&repo, "nope", None).is_err());
    }
}
