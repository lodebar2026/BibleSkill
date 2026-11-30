//! 原文读经（studio）桌面外壳：只做启动。
//!
//! 1. 用登录 shell 取 PATH（从 Finder 打开的应用不继承 shell 的 PATH，nvm 的 node、agy、claude 都在那里面）；
//! 2. 用这个 PATH 启动 Node 服务 apps/studio/server/dist/main.js（--exit-with-stdin：外壳退出、stdin 关闭时它跟着退出）；
//! 3. 读到它打印的 `STUDIO_READY <地址>` 后让窗口打开那个地址。
//!
//! 业务逻辑都在 Node 服务里（与 MCP 服务、命令行共用同一套 TS 代码），这里不重写。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, RunEvent, Url};

/// 仓库根目录：环境变量 BIBLESKILL_ROOT 优先（换了仓库位置时用），否则用构建时写入的路径。
fn repo_root() -> PathBuf {
    std::env::var("BIBLESKILL_ROOT").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from(env!("BIBLESKILL_ROOT")))
}

/// 登录 shell 里的 PATH；取不到时用当前 PATH 加上常见位置。
fn login_path() -> String {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let output = Command::new(&shell)
        .args(["-ilc", "printf '__PATH__%s__END__' \"$PATH\""])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output();
    if let Ok(output) = output {
        let text = String::from_utf8_lossy(&output.stdout);
        if let (Some(start), Some(end)) = (text.find("__PATH__"), text.find("__END__")) {
            let path = &text[start + 8..end];
            if !path.is_empty() {
                return path.to_string();
            }
        }
    }
    let current = std::env::var("PATH").unwrap_or_default();
    format!("{current}:/opt/homebrew/bin:/usr/local/bin")
}

/// 出错时在启动页上显示原因。
fn show_error(app: &tauri::AppHandle, message: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let escaped = serde_escape(message);
        let _ = window.eval(&format!("window.showError && window.showError({escaped})"));
    }
}

fn serde_escape(text: &str) -> String {
    let mut out = String::from("\"");
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn start_server(app: tauri::AppHandle, child_slot: Arc<Mutex<Option<Child>>>) {
    std::thread::spawn(move || {
        let root = repo_root();
        let server = root.join("apps/studio/server/dist/main.js");
        if !server.exists() {
            show_error(&app, &format!("找不到 {}：先在仓库里运行 pnpm build（或重跑 scripts/install.sh）", server.display()));
            return;
        }
        let path = login_path();
        let spawned = Command::new("node")
            .arg(&server)
            .arg("--exit-with-stdin")
            .env("PATH", &path)
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = match spawned {
            Ok(child) => child,
            Err(error) => {
                show_error(&app, &format!("启动 node 失败：{error}。确认已安装 Node.js 22.13 以上（PATH：{path}）"));
                return;
            }
        };
        let stdout = child.stdout.take().unwrap();
        let stderr = child.stderr.take().unwrap();
        *child_slot.lock().unwrap() = Some(child);

        let errors = Arc::new(Mutex::new(Vec::<String>::new()));
        {
            let errors = errors.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    eprintln!("[studio] {line}");
                    let mut list = errors.lock().unwrap();
                    list.push(line);
                    if list.len() > 20 {
                        list.remove(0);
                    }
                }
            });
        }
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(url) = line.strip_prefix("STUDIO_READY ") {
                if let (Some(window), Ok(url)) = (app.get_webview_window("main"), Url::parse(url.trim())) {
                    let _ = window.navigate(url);
                }
            } else {
                println!("[studio] {line}");
            }
        }
        // stdout 关了：服务退出了
        std::thread::sleep(Duration::from_millis(200));
        let detail = errors.lock().unwrap().join("\n");
        show_error(&app, &format!("Node 服务已退出。\n{detail}"));
    });
}

fn main() {
    let child_slot: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let slot = child_slot.clone();
    let app = tauri::Builder::default()
        .setup(move |app| {
            start_server(app.handle().clone(), slot.clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("启动原文读经失败");
    app.run(move |_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(mut child) = child_slot.lock().unwrap().take() {
                // 关掉 stdin，服务自己收尾（取消在跑的模型）；稍等不退就杀掉
                drop(child.stdin.take());
                for _ in 0..20 {
                    if let Ok(Some(_)) = child.try_wait() {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                let _ = child.kill();
            }
        }
    });
}
