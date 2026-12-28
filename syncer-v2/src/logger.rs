use std::io::{self, Write};

pub fn init() {}

pub fn log(msg: &str) {
    let mut out = io::stdout();
    let _ = writeln!(out, "[MD同步器] {}", msg);
}
