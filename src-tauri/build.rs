fn main() {
    // Windows embeds icon.ico in the executable resource section. Without this
    // watch, replacing the icon can reuse the previous resource object.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
