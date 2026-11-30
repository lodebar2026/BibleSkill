fn main() {
    // 仓库根目录（apps/studio/src-tauri 往上三级）写进程序：.app 运行时据此找到 Node 服务 apps/studio/server/dist/main.js
    let manifest = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let root = manifest.join("../../..").canonicalize().unwrap();
    println!("cargo:rustc-env=BIBLESKILL_ROOT={}", root.display());
    tauri_build::build()
}
