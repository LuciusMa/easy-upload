// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

const BACKEND_PORT: u16 = 18080;

/// 生成或读取持久化的 64 位 hex 密钥，保存到数据目录
fn load_or_create_hex_secret(app_data_dir: &PathBuf, file_name: &str) -> Result<String, String> {
    fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
    let key_path = app_data_dir.join(file_name);
    if key_path.exists() {
        let content = fs::read_to_string(&key_path).map_err(|e| e.to_string())?;
        let trimmed = content.trim();
        if trimmed.len() == 64 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(trimmed.to_string());
        }
    }
    // 生成新密钥
    let key = (0..32)
        .map(|_| format!("{:02x}", rand::random::<u8>()))
        .collect::<String>();
    fs::write(&key_path, &key).map_err(|e| e.to_string())?;
    Ok(key)
}

/// 凭证加密密钥
fn ensure_encryption_key(app_data_dir: &PathBuf) -> Result<String, String> {
    load_or_create_hex_secret(app_data_dir, "encryption.key")
}

/// JWT 签名密钥（每个安装实例独立生成，避免源码中的固定密钥）
fn ensure_jwt_secret(app_data_dir: &PathBuf) -> Result<String, String> {
    load_or_create_hex_secret(app_data_dir, "jwt.key")
}

#[tauri::command]
fn get_backend_port() -> u16 {
    BACKEND_PORT
}

fn start_backend(app: &AppHandle) -> Result<CommandChild, String> {
    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|e| format!("获取资源目录失败: {e}"))?;
    let bundle_path = resource_dir.join("resources").join("backend").join("bundle.cjs");

    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("获取数据目录失败: {e}"))?;
    fs::create_dir_all(&app_data_dir).map_err(|e| e.to_string())?;

    let enc_key = ensure_encryption_key(&app_data_dir)?;
    let jwt_secret = ensure_jwt_secret(&app_data_dir)?;

    let db_path = app_data_dir.join("easyupload.db");
    let tmp_dir = app_data_dir.join("tmp");
    let log_dir = app_data_dir.join("logs");
    fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&log_dir).map_err(|e| e.to_string())?;

    let (mut rx, child) = app
        .shell()
        .sidecar("backend")
        .map_err(|e| format!("创建 sidecar 失败: {e}"))?
        .args([bundle_path.to_string_lossy().to_string()])
        .env("DEPLOY_MODE", "desktop")
        .env("NODE_ENV", "production")
        .env("HOST", "127.0.0.1")
        .env("PORT", BACKEND_PORT.to_string())
        .env("APP_ENCRYPTION_KEY", &enc_key)
        .env("JWT_SECRET", &jwt_secret)
        .env("DB_PATH", db_path.to_string_lossy().to_string())
        .env("TEMP_DIR", tmp_dir.to_string_lossy().to_string())
        .env("LOG_DIR", log_dir.to_string_lossy().to_string())
        .env("CORS_ORIGINS", "")
        .spawn()
        .map_err(|e| format!("启动后端 sidecar 失败: {e}"))?;

    // 异步转发后端日志
    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(line) => println!("[backend] {}", String::from_utf8_lossy(&line)),
                CommandEvent::Stderr(line) => eprintln!("[backend] {}", String::from_utf8_lossy(&line)),
                _ => {}
            }
        }
    });

    Ok(child)
}

async fn wait_backend_ready(timeout_secs: u64) -> Result<(), String> {
    let url = format!("http://127.0.0.1:{BACKEND_PORT}/health");
    let start = std::time::Instant::now();
    while start.elapsed().as_secs() < timeout_secs {
        if let Ok(resp) = reqwest::get(&url).await {
            if resp.status().is_success() {
                return Ok(());
            }
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Err(format!("后端在 {timeout_secs}s 内未就绪"))
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![get_backend_port])
        .setup(|app| {
            let handle = app.handle().clone();
            let child = start_backend(&handle).map_err(|e| {
                eprintln!("后端启动失败: {e}");
                e
            })?;
            // 存起来供窗口关闭时 kill
            app.manage(std::sync::Mutex::new(Some(child)));

            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = wait_backend_ready(30).await {
                    eprintln!("{e}");
                    return;
                }
                // 后端就绪后创建窗口
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.show();
                } else {
                    let _ = tauri::WebviewWindowBuilder::new(
                        &handle,
                        "main",
                        tauri::WebviewUrl::App("index.html".into()),
                    )
                    .title("EasyUpload")
                    .inner_size(1200.0, 800.0)
                    .visible(false)
                    .build();
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(child_mutex) = window.app_handle().try_state::<std::sync::Mutex<Option<CommandChild>>>() {
                    if let Ok(mut guard) = child_mutex.lock() {
                        if let Some(child) = guard.take() {
                            let _ = child.kill();
                        }
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        std::env::temp_dir().join(format!("easyupload-test-{}", rand::random::<u64>()))
    }

    #[test]
    fn ensure_encryption_key_creates_and_reuses_64_hex_key() {
        let dir = temp_dir();

        let first = ensure_encryption_key(&dir).expect("创建密钥失败");
        assert_eq!(first.len(), 64);
        assert!(first.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(dir.join("encryption.key").exists());

        let second = ensure_encryption_key(&dir).expect("复用密钥失败");
        assert_eq!(first, second);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_encryption_key_replaces_each_kind_of_invalid_file() {
        let invalid_keys = [
            "not-a-valid-key".to_string(),
            "g".repeat(64),
            "a".repeat(63),
        ];

        for invalid in invalid_keys {
            let dir = temp_dir();
            fs::create_dir_all(&dir).expect("创建测试目录失败");
            fs::write(dir.join("encryption.key"), &invalid).expect("写入无效密钥失败");

            let key = ensure_encryption_key(&dir).expect("替换无效密钥失败");
            assert_eq!(key.len(), 64);
            assert!(key.chars().all(|c| c.is_ascii_hexdigit()));
            assert_ne!(key, invalid);

            fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn ensure_jwt_secret_creates_separate_file() {
        let dir = temp_dir();

        let jwt = ensure_jwt_secret(&dir).expect("创建 JWT 密钥失败");
        assert_eq!(jwt.len(), 64);
        assert!(dir.join("jwt.key").exists());
        assert_eq!(ensure_jwt_secret(&dir).expect("复用 JWT 密钥失败"), jwt);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn backend_port_is_fixed() {
        assert_eq!(get_backend_port(), 18080);
    }
}
