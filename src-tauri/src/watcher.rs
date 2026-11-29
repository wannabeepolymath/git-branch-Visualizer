//! notify watcher on the active repo's git dir. Keeps only changes to what the app
//! shows (refs, HEAD, index, config), debounces ~300ms, and emits the Tauri event
//! `repo-changed` with `{ "repoId": "<id>", "changedAt": <unix ms> }` — but only
//! while the window is visible: showing it refreshes anyway (see `onWindowShown`).

use crate::state::AppState;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const DEBOUNCE: Duration = Duration::from_millis(300);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RepoChanged {
    repo_id: String,
    /// When the last change of the burst was seen. The frontend skips the event if
    /// it already refreshed after this — the usual case after the app's own action.
    changed_at: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// True for paths whose change can alter what the app shows: refs (branches, tags,
/// remotes — loose, packed or reftable), HEAD, the index (status), config
/// (upstreams), the shallow boundary, and linked worktrees' HEAD, index, lock and
/// location. Everything else under .git is churn — objects, logs, and other
/// tools' files: one busy repo touched 150+ of those a minute (measured), each
/// burst costing a full refresh. `.lock` files are git's write-then-rename temps;
/// the rename onto the real name is what counts. A path outside `git_dirs` (an
/// unexpected spelling of the same dir) counts, so a mismatch fails open.
fn is_relevant(git_dirs: &[PathBuf], path: &Path) -> bool {
    if path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.ends_with(".lock"))
    {
        return false;
    }
    let Some(rel) = git_dirs.iter().find_map(|d| path.strip_prefix(d).ok()) else {
        return true;
    };
    let parts: Vec<&str> = rel.iter().filter_map(|c| c.to_str()).collect();
    matches!(
        parts.as_slice(),
        [] | ["HEAD" | "index" | "packed-refs" | "config"]
            | ["refs"]
            | ["refs", "heads" | "remotes" | "tags", ..]
            | ["worktrees"]
            | ["worktrees", _]
            | ["worktrees", _, "HEAD" | "index" | "locked" | "gitdir"]
            | ["reftable", ..] // refs in a reftable repo
            | ["shallow"] // deepening a shallow clone grows the log
    )
}

fn window_visible(app: &AppHandle) -> bool {
    app.get_webview_window(crate::MAIN_WINDOW)
        .is_none_or(|w| w.is_visible().unwrap_or(true))
}

/// A watcher for `repo_id` on the repo's git dir (plus its debounce thread, which
/// ends when the watcher is dropped).
/// In a linked worktree `.git` is a file pointing at the shared git dir — resolve
/// and watch that instead (it also holds the worktree's HEAD/index, under
/// `worktrees/<name>/`). Best-effort: returns Err if nothing watchable exists.
fn start(app: &AppHandle, repo_id: &str, repo_path: &str) -> Result<RecommendedWatcher, String> {
    let mut git_dir = PathBuf::from(repo_path).join(".git");
    if !git_dir.is_dir() {
        git_dir = PathBuf::from(crate::git::common_dir(repo_path)?);
    }
    if !git_dir.is_dir() {
        return Err(format!("{} is not a .git directory", git_dir.display()));
    }
    // FSEvents reports resolved paths; match either spelling.
    let mut git_dirs = vec![git_dir.clone()];
    if let Ok(real) = git_dir.canonicalize() {
        if real != git_dir {
            git_dirs.push(real);
        }
    }

    let (tx, rx) = mpsc::channel::<u64>();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res {
            // No paths = a rescan request: something may have changed.
            if event.paths.is_empty() || event.paths.iter().any(|p| is_relevant(&git_dirs, p)) {
                let _ = tx.send(now_ms());
            }
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(&git_dir, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    // Debounce thread: coalesce bursts, emit once things go quiet.
    let app = app.clone();
    let id = repo_id.to_string();
    std::thread::spawn(move || {
        while let Ok(mut last) = rx.recv() {
            // Drain until 300ms of silence (or the sender is dropped).
            loop {
                match rx.recv_timeout(DEBOUNCE) {
                    Ok(t) => last = last.max(t),
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            if window_visible(&app) {
                let _ = app.emit("repo-changed", RepoChanged { repo_id: id.clone(), changed_at: last });
            }
        }
    });

    Ok(watcher)
}

/// If `repo_id` is the active repo, make it the only watched one. Called on every
/// refresh (from `get_branches`) and on switching repos, so it also covers launch
/// and a watcher that failed to start (repo folder unreachable — external volume,
/// renamed dir) and would otherwise stay dead all session. Other repos' events
/// were dropped by the frontend anyway. A healthy watcher costs one map lookup and
/// is never restarted.
///
/// The active-repo check and the install happen under the watchers lock, so a
/// slow request for the previous repo can't take the watcher back after a switch:
/// whichever runs second sees the switch. (Lock order: watchers, then settings —
/// nothing holds settings while taking watchers.)
pub fn ensure(app: &AppHandle, state: &AppState, repo_id: &str, repo_path: &str) {
    let Ok(mut watchers) = state.watchers.lock() else { return }; // poisoned: leave it
    let active = state.settings.lock().ok().and_then(|s| s.active_repo_id.clone());
    if active.as_deref() != Some(repo_id) {
        return;
    }
    watchers.retain(|k, _| k == repo_id); // dropping a watcher ends its thread
    if !watchers.contains_key(repo_id) {
        if let Ok(w) = start(app, repo_id, repo_path) {
            watchers.insert(repo_id.to_string(), w);
        }
    }
}

/// Stop the watcher for `repo_id` (dropping it ends the debounce thread).
pub fn stop(state: &AppState, repo_id: &str) {
    if let Ok(mut w) = state.watchers.lock() {
        w.remove(repo_id);
    }
}

#[cfg(test)]
mod tests {
    use super::is_relevant;
    use notify::{RecursiveMode, Watcher};
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    /// The filter's premise, against the real OS watcher: git's write-then-rename
    /// of a ref and of the index must surface as a relevant path, not only as the
    /// ignored `.lock`.
    #[test]
    fn real_git_writes_reach_the_filter() {
        let dir = std::env::temp_dir().join("bv-watch-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let git = |args: &[&str]| {
            let ok = Command::new("git").arg("-C").arg(&dir)
                .args(["-c", "user.email=t@x.io", "-c", "user.name=T", "-c", "commit.gpgsign=false"])
                .args(args)
                .output().unwrap().status.success();
            assert!(ok, "git {args:?}");
        };
        Command::new("git").args(["init", "-q", "-b", "main"]).arg(&dir).output().unwrap();
        std::fs::write(dir.join("f"), "1").unwrap();
        git(&["add", "f"]);
        git(&["commit", "-qm", "one"]);

        let git_dir = dir.join(".git");
        let dirs = vec![git_dir.clone(), git_dir.canonicalize().unwrap()];
        let (tx, rx) = mpsc::channel::<PathBuf>();
        let mut w = notify::recommended_watcher(move |r: notify::Result<notify::Event>| {
            if let Ok(e) = r {
                for p in e.paths {
                    let _ = tx.send(p);
                }
            }
        })
        .unwrap();
        w.watch(&git_dir, RecursiveMode::Recursive).unwrap();
        std::thread::sleep(Duration::from_millis(300)); // let the stream start

        let saw = |what: &str, want: &dyn Fn(&Path) -> bool| {
            let end = Instant::now() + Duration::from_secs(5);
            while let Ok(p) = rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
                if is_relevant(&dirs, &p) && want(&p) {
                    while rx.try_recv().is_ok() {}
                    return;
                }
            }
            panic!("no relevant event for {what}");
        };
        git(&["branch", "feature"]);
        saw("new branch", &|p| p.ends_with("refs/heads/feature"));
        std::fs::write(dir.join("f"), "2").unwrap();
        git(&["add", "f"]);
        saw("index update", &|p| p.ends_with("index"));
        git(&["update-ref", "refs/heads/feature", "HEAD~0"]);
        git(&["branch", "-D", "feature"]);
        saw("branch delete", &|p| p.ends_with("refs/heads/feature") || p.ends_with("packed-refs"));
    }

    #[test]
    fn only_shown_state_counts() {
        let dirs = [PathBuf::from("/r/.git"), PathBuf::from("/private/r/.git")];
        let yes = |p: &str| is_relevant(&dirs, Path::new(p));
        for p in [
            "/r/.git/HEAD",
            "/r/.git/index",
            "/r/.git/packed-refs",
            "/r/.git/config",
            "/r/.git/refs/heads/feature/x",
            "/r/.git/refs/remotes/origin/main",
            "/r/.git/refs/tags/v1",
            "/r/.git/worktrees/wt/HEAD",
            "/r/.git/worktrees/wt/index",
            "/r/.git/worktrees/wt/locked", // worktree lock / unlock
            "/r/.git/worktrees/wt/gitdir", // worktree move
            "/r/.git/reftable/tables.list",
            "/r/.git/shallow",
            "/r/.git/worktrees/wt", // a worktree added/removed as a whole
            "/private/r/.git/refs/heads/main", // the resolved spelling
            "/elsewhere/odd", // unknown spelling: fail open
        ] {
            assert!(yes(p), "{p} should count");
        }
        for p in [
            "/r/.git/objects/ab/cdef",
            "/r/.git/logs/HEAD",
            "/r/.git/logs/refs/heads/main",
            "/r/.git/index.lock",
            "/r/.git/refs/heads/main.lock",
            "/r/.git/refs/t3/checkpoint",
            "/r/.git/t3-checkpoint-indexes/x/index",
            "/r/.git/worktrees/wt/logs/HEAD",
            "/r/.git/FETCH_HEAD",
            "/r/.git/sg-reviewed-shas",
        ] {
            assert!(!yes(p), "{p} should be ignored");
        }
    }
}
