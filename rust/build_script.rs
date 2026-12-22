fn main() {
    // The migrations are embedded in the binary, and cargo does not watch folders outside the crate.
    println!("cargo:rerun-if-changed=../apps/dokploy/drizzle");
}
