fn main() {
    // cargo does not notice files that are added to a folder that a macro embeds.
    println!("cargo:rerun-if-changed=migrations");
}
