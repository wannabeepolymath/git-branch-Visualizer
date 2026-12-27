//! Tauri commands — the IPC surface for the frontend.
//! Git-invoking commands are `async` (they call blocking git directly, which is
//! fine for this app's scale). Errors are human-readable strings.
// ponytail: async fns run blocking git on a runtime worker; swap to spawn_blocking
// only if a git call is ever measured to starve the executor.

use crate::git;
use crate::state::{AppState, RepoInfo, Settings};
use crate::watcher;
use std::path::Path;
use tauri::{AppHandle, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;

/// Persist the current settings to disk.
fn save(state: &AppState) -> Result<(), String> {
    state.save()
}

/// Working directory a worktree-sensitive command should run in. `None`/empty →
/// the repo's main path. Otherwise the path is validated to be a worktree of this
/// repo (shares its common git dir) before being trusted as a cwd.
// ponytail: two `rev-parse` spawns per routed action, re-checked every time on
// purpose: a cached answer would trust a path later reused by another repo, and
// discard would then destroy work there.
fn work_dir(
    state: &AppState,
    repo_id: &str,
    worktree_path: Option<String>,
) -> Result<String, String> {
    let repo = state.repo_path(repo_id)?;
    match worktree_path {
        Some(wt) if !wt.is_empty() && wt != repo => {
            if git::common_dir(&repo)? == git::common_dir(&wt)? {
                Ok(wt)
            } else {
                Err(format!("not a worktree of this repo: {wt}"))
            }
        }
        _ => Ok(repo),
    }
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Result<Settings, String> {
    state.snapshot()
}

/// Quit the app. The popover is menu-bar-only (no Dock icon, no app menu), so
/// the Settings button calling this is the only in-app way to quit.
#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

/// Reset the popover to its default size and re-anchor it under the tray icon
/// (manual override for when the user has dragged/resized it away). See
/// `toggle_popover`. Resize happens first because TrayCenter's x depends on the
/// window width.
// ponytail: default size mirrors tauri.conf.json's window config — keep in sync.
#[tauri::command]
pub fn recenter_window(app: AppHandle) -> Result<(), String> {
    use tauri::{LogicalSize, Manager};
    let window = app
        .get_webview_window(crate::MAIN_WINDOW)
        .ok_or("main window not found")?;
    window
        .set_size(LogicalSize::new(420.0, 560.0))
        .map_err(|e| e.to_string())?;
    crate::platform::anchor_window(&window);
    Ok(())
}

/// The two values that depend on where we're running. Deliberately NOT fields on
/// `Settings`: that struct is also the `update_settings` round-trip payload, so a
/// read-only field parked there would be echoed back and persisted as junk.
/// Neither value changes while the app runs — the frontend fetches this once.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    platform: &'static str,
    shortcut_supported: bool,
    can_self_update: bool,
}

#[tauri::command]
pub fn get_platform_info() -> PlatformInfo {
    PlatformInfo {
        // "macos" | "linux" | "windows", straight from the compiler.
        platform: std::env::consts::OS,
        shortcut_supported: crate::platform::shortcut_supported(),
        can_self_update: crate::platform::can_self_update(),
    }
}

// Commands that persist settings are `async` so they run on the tokio pool: a
// plain `fn` command runs on the macOS main (UI) thread, and a save ends in a
// full disk flush (F_FULLFSYNC): 8 ms median, 167 ms worst, measured.
// The global-shortcut plugin hops to the main thread for registration itself.
#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    let old = state.snapshot()?;

    // Re-register the global shortcut if it changed. Register the new combo
    // BEFORE dropping the old one — a failed registration (combo taken by
    // another app) must leave the old shortcut working, not strand the user
    // with no hotkey.
    if settings.shortcut != old.shortcut {
        let gs = app.global_shortcut();
        gs.register(settings.shortcut.as_str())
            .map_err(|e| format!("invalid shortcut '{}': {e}", settings.shortcut))?;
        let _ = gs.unregister(old.shortcut.as_str());
    }

    // Enable/disable autostart if it changed.
    if settings.launch_at_login != old.launch_at_login {
        let al = app.autolaunch();
        if settings.launch_at_login {
            al.enable().map_err(|e| e.to_string())?;
        } else {
            al.disable().map_err(|e| e.to_string())?;
        }
    }

    // Window mode is four window flags applied live — no restart, no second window.
    if settings.window_mode != old.window_mode {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) {
            crate::apply_window_mode(&window, &settings.window_mode);
        }
    }

    {
        // The repo list and active repo belong to add/remove/set_active_repo. This
        // command now runs in parallel with them, and its blob was read before they
        // ran — writing those two fields back would undo a removal or a switch.
        let mut s = state.settings.lock().map_err(|e| e.to_string())?;
        let (repos, active) = (std::mem::take(&mut s.repos), s.active_repo_id.take());
        *s = settings;
        (s.repos, s.active_repo_id) = (repos, active);
    }
    save(&state)?;
    state.snapshot()
}

#[tauri::command]
pub async fn pick_repo_folder(app: AppHandle) -> Result<Option<String>, String> {
    use std::sync::atomic::Ordering;
    use tauri::Manager;

    // Flag the dialog so the popover's hide-on-blur doesn't fire while the
    // native picker holds focus (the picker steals focus from the popover).
    let state: State<AppState> = app.state();
    state.dialog_open.store(true, Ordering::SeqCst);

    // The blocking picker must not run on the main thread; use the async callback
    // and wait on a channel (the dialog runs on the event loop meanwhile).
    let (tx, rx) = std::sync::mpsc::channel();
    let mut dialog = app.dialog().file();
    let window = app.get_webview_window(crate::MAIN_WINDOW);
    if let Some(w) = &window {
        dialog = dialog.set_parent(w);
    }
    dialog.pick_folder(move |f| {
        let _ = tx.send(f);
    });
    let picked = rx.recv().map_err(|e| e.to_string());

    state.dialog_open.store(false, Ordering::SeqCst);
    // Bring the popover back to front so the user lands where they left off.
    if let Some(w) = &window {
        let _ = w.show();
        let _ = w.set_focus();
    }
    Ok(picked?.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn add_repo(
    state: State<'_, AppState>,
    path: String,
) -> Result<RepoInfo, String> {
    let toplevel = git::resolve_toplevel(&path)?;
    // The canonical path IS the id: stable across runs and Rust versions (a
    // hash wasn't), and dedupe is a straight path comparison. Old hash-based
    // ids persist in existing configs and keep working — they're only ever
    // compared, never recomputed.
    let id = toplevel.clone();

    {
        let mut s = state.settings.lock().map_err(|e| e.to_string())?;
        if let Some(existing) = s.repos.iter().find(|r| r.path == toplevel) {
            return Ok(existing.clone());
        }
        let name = Path::new(&toplevel)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&toplevel)
            .to_string();
        let info = RepoInfo {
            id: id.clone(),
            name,
            path: toplevel.clone(),
        };
        s.repos.push(info);
        if s.active_repo_id.is_none() {
            s.active_repo_id = Some(id.clone());
        }
    }
    save(&state)?; // no watcher here: only the active repo is watched (`watcher::ensure`)

    let info = state
        .settings
        .lock()
        .map_err(|e| e.to_string())?
        .repos
        .iter()
        .find(|r| r.id == id)
        .cloned()
        .ok_or_else(|| "repo vanished".to_string())?;
    Ok(info)
}

/// Returns the updated settings, saving the frontend a `get_settings` round trip.
#[tauri::command]
pub async fn remove_repo(state: State<'_, AppState>, repo_id: String) -> Result<Settings, String> {
    {
        let mut s = state.settings.lock().map_err(|e| e.to_string())?;
        s.repos.retain(|r| r.id != repo_id);
        // A re-added repo (same path → same id) should come back pinned.
        s.hidden_repo_ids.retain(|id| id != &repo_id);
        if s.active_repo_id.as_deref() == Some(repo_id.as_str()) {
            s.active_repo_id = s.repos.first().map(|r| r.id.clone());
        }
    }
    watcher::stop(&state, &repo_id);
    save(&state)?;
    state.snapshot()
}

/// Reorders the repo list (the header rail's order). Listed ids come first in the
/// given order; any id not listed keeps its relative place after them.
#[tauri::command]
pub async fn reorder_repos(state: State<'_, AppState>, repo_ids: Vec<String>) -> Result<Settings, String> {
    {
        let mut s = state.settings.lock().map_err(|e| e.to_string())?;
        s.repos
            .sort_by_key(|r| repo_ids.iter().position(|id| *id == r.id).unwrap_or(usize::MAX));
    }
    save(&state)?;
    state.snapshot()
}

/// Returns the updated settings, saving the frontend a `get_settings` round trip.
/// Moves the (single) repo watcher to the new active repo.
#[tauri::command]
pub async fn set_active_repo(
    app: AppHandle,
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Settings, String> {
    let path = {
        let mut s = state.settings.lock().map_err(|e| e.to_string())?;
        let path = s
            .repos
            .iter()
            .find(|r| r.id == repo_id)
            .map(|r| r.path.clone())
            .ok_or_else(|| format!("repo not found: {repo_id}"))?;
        s.active_repo_id = Some(repo_id.clone());
        path
    };
    watcher::ensure(&app, &state, &repo_id, &path);
    save(&state)?;
    state.snapshot()
}

#[tauri::command]
pub async fn get_branches(
    app: AppHandle,
    state: State<'_, AppState>,
    repo_id: String,
) -> Result<Vec<git::BranchInfo>, String> {
    let path = state.repo_path(&repo_id)?;
    // Runs on every refresh: starts the active repo's watcher at launch, and retries
    // one that failed to start (repo unreachable then). A no-op for any other repo.
    watcher::ensure(&app, &state, &repo_id, &path);
    let show_remotes = state.snapshot()?.show_remote_branches;
    git::get_branches(&path, show_remotes)
}

#[tauri::command]
pub async fn get_worktrees(
    state: State<'_, AppState>,
    repo_id: String,
    metadata_only: Option<bool>,
) -> Result<Vec<git::WorktreeInfo>, String> {
    let path = state.repo_path(&repo_id)?;
    if metadata_only == Some(true) {
        return git::worktree_metadata(&path);
    }
    git::get_worktrees(&path)
}

/// Open a worktree with a configured target (editor / terminal / file manager).
#[tauri::command]
pub async fn open_worktree(
    state: State<'_, AppState>,
    repo_id: String,
    worktree_path: String,
    target_id: String,
) -> Result<(), String> {
    let path = work_dir(&state, &repo_id, Some(worktree_path))?;
    let command = {
        let s = state.settings.lock().map_err(|e| e.to_string())?;
        s.open_targets
            .iter()
            .find(|t| t.id == target_id)
            .map(|t| t.command.clone())
    }
    .ok_or_else(|| format!("open target not found: {target_id}"))?;
    crate::open::run(&command, &path)
}

#[tauri::command]
pub async fn get_log(
    state: State<'_, AppState>,
    repo_id: String,
    refs: Vec<String>,
    skip: u32,
    limit: u32,
    query: String,
    seq: u64,
    linear_hint: Option<bool>,
) -> Result<Vec<git::CommitInfo>, String> {
    let path = state.repo_path(&repo_id)?;
    git::get_log(&path, &refs, skip, limit, &query, seq, linear_hint.unwrap_or(false))
}

#[tauri::command]
pub async fn get_commit(
    state: State<'_, AppState>,
    repo_id: String,
    hash: String,
) -> Result<git::CommitDetail, String> {
    let path = state.repo_path(&repo_id)?;
    git::get_commit(&path, &hash)
}

#[tauri::command]
pub async fn diff_commit_file(
    state: State<'_, AppState>,
    repo_id: String,
    hash: String,
    path: String,
) -> Result<String, String> {
    let repo = state.repo_path(&repo_id)?;
    git::diff_commit_file(&repo, &hash, &path)
}

#[tauri::command]
pub async fn repo_stat(
    state: State<'_, AppState>,
    repo_id: String,
    include_status: Option<bool>,
) -> Result<git::RepoStat, String> {
    git::repo_stat(&state.repo_path(&repo_id)?, include_status.unwrap_or(false))
}

#[tauri::command]
pub async fn get_status(
    state: State<'_, AppState>,
    repo_id: String,
    worktree_path: Option<String>,
) -> Result<git::WorkingStatus, String> {
    let path = work_dir(&state, &repo_id, worktree_path)?;
    git::get_status(&path)
}

#[tauri::command]
pub async fn diff_file(
    state: State<'_, AppState>,
    repo_id: String,
    path: String,
    staged: bool,
    untracked: bool,
    worktree_path: Option<String>,
) -> Result<String, String> {
    let repo = work_dir(&state, &repo_id, worktree_path)?;
    git::diff_file(&repo, &path, staged, untracked)
}

#[tauri::command]
pub async fn stage_files(
    state: State<'_, AppState>,
    repo_id: String,
    paths: Vec<String>,
    worktree_path: Option<String>,
) -> Result<(), String> {
    let repo = work_dir(&state, &repo_id, worktree_path)?;
    git::stage(&repo, &paths)
}

#[tauri::command]
pub async fn unstage_files(
    state: State<'_, AppState>,
    repo_id: String,
    paths: Vec<String>,
    worktree_path: Option<String>,
) -> Result<(), String> {
    let repo = work_dir(&state, &repo_id, worktree_path)?;
    git::unstage(&repo, &paths)
}

#[tauri::command]
pub async fn discard_files(
    state: State<'_, AppState>,
    repo_id: String,
    paths: Vec<String>,
    untracked: bool,
    worktree_path: Option<String>,
) -> Result<(), String> {
    let repo = work_dir(&state, &repo_id, worktree_path)?;
    git::discard(&repo, &paths, untracked)
}

#[tauri::command]
pub async fn checkout(
    state: State<'_, AppState>,
    repo_id: String,
    ref_name: String,
    worktree_path: Option<String>,
) -> Result<(), String> {
    let path = work_dir(&state, &repo_id, worktree_path)?;
    git::checkout(&path, &ref_name)
}

#[tauri::command]
pub async fn create_branch(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    from_ref: String,
) -> Result<(), String> {
    let path = state.repo_path(&repo_id)?;
    git::create_branch(&path, &name, &from_ref)
}

#[tauri::command]
pub async fn rename_branch(
    state: State<'_, AppState>,
    repo_id: String,
    old_name: String,
    new_name: String,
) -> Result<(), String> {
    let path = state.repo_path(&repo_id)?;
    git::rename_branch(&path, &old_name, &new_name)
}

#[tauri::command]
pub async fn delete_branch(
    state: State<'_, AppState>,
    repo_id: String,
    name: String,
    force: bool,
) -> Result<(), String> {
    let path = state.repo_path(&repo_id)?;
    git::delete_branch(&path, &name, force)
}

/// Ok(true) if any ref changed — the frontend's toast says so honestly.
#[tauri::command]
pub async fn fetch_repo(state: State<'_, AppState>, repo_id: String) -> Result<bool, String> {
    let path = state.repo_path(&repo_id)?;
    git::fetch(&path)
}

/// Pull runs in the focused worktree — it merges into a working tree, so it must
/// target the same one the rest of the UI is acting on. Ok(false) = already up
/// to date (nothing was pulled).
#[tauri::command]
pub async fn pull_repo(
    state: State<'_, AppState>,
    repo_id: String,
    worktree_path: Option<String>,
) -> Result<bool, String> {
    let path = work_dir(&state, &repo_id, worktree_path)?;
    git::pull(&path)
}

#[tauri::command]
pub async fn push_branch(
    state: State<'_, AppState>,
    repo_id: String,
    branch: String,
    upstream: Option<String>,
    set_upstream: bool,
    force: bool,
) -> Result<(), String> {
    let path = state.repo_path(&repo_id)?;
    git::push(&path, &branch, upstream.as_deref(), set_upstream, force)
}

/// Commit the staged changes in the focused worktree; with `push`, then push its
/// branch. Returns the new commit's short hash. A failed push after a successful
/// commit says so — the commit is kept.
#[tauri::command]
pub async fn commit_changes(
    state: State<'_, AppState>,
    repo_id: String,
    message: String,
    push: bool,
    worktree_path: Option<String>,
) -> Result<String, String> {
    let path = work_dir(&state, &repo_id, worktree_path)?;
    let hash = git::commit(&path, &message)?;
    if push {
        git::push_head(&path).map_err(|e| format!("Committed {hash}, but the push failed:\n{e}"))?;
    }
    Ok(hash)
}

/// `head` against `base`, PR-style. Refs are shared by every worktree, so this
/// runs in the repo's main path.
#[tauri::command]
pub async fn compare_refs(
    state: State<'_, AppState>,
    repo_id: String,
    base: String,
    head: String,
) -> Result<git::Comparison, String> {
    let path = state.repo_path(&repo_id)?;
    git::compare(&path, &base, &head)
}

#[tauri::command]
pub async fn diff_range_file(
    state: State<'_, AppState>,
    repo_id: String,
    base: String,
    head: String,
    path: String,
) -> Result<String, String> {
    let repo = state.repo_path(&repo_id)?;
    git::diff_range_file(&repo, &base, &head, &path)
}

/// New worktree for `branch` (created from `from` if it doesn't exist yet).
/// Returns its path.
#[tauri::command]
pub async fn add_worktree(
    state: State<'_, AppState>,
    repo_id: String,
    branch: String,
    from: String,
) -> Result<String, String> {
    let path = state.repo_path(&repo_id)?;
    git::add_worktree(&path, &branch, &from)
}

#[tauri::command]
pub async fn remove_worktree(
    state: State<'_, AppState>,
    repo_id: String,
    worktree_path: String,
    delete_ignored: bool,
) -> Result<(), String> {
    let path = state.repo_path(&repo_id)?;
    git::remove_worktree(&path, &worktree_path, delete_ignored)
}

#[tauri::command]
pub async fn prune_worktrees(state: State<'_, AppState>, repo_id: String) -> Result<(), String> {
    let path = state.repo_path(&repo_id)?;
    git::prune_worktrees(&path)
}

/// Commits on `branch` its upstream doesn't have yet (see git::outgoing_commits).
#[tauri::command]
pub async fn outgoing_commits(
    state: State<'_, AppState>,
    repo_id: String,
    branch: String,
    upstream: Option<String>,
) -> Result<Vec<String>, String> {
    let path = state.repo_path(&repo_id)?;
    git::outgoing_commits(&path, &branch, upstream.as_deref())
}

/// Each (checkpoint commit, branch) pair's tip and new-commit count.
#[tauri::command]
pub async fn review_states(
    state: State<'_, AppState>,
    repo_id: String,
    items: Vec<(String, String)>,
) -> Result<Vec<git::ReviewState>, String> {
    let path = state.repo_path(&repo_id)?;
    Ok(git::review_states(&path, &items))
}
