fn main() {
    // tauri-build does not watch the icon, so an icon swap never reaches the
    // Windows resource without this.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
