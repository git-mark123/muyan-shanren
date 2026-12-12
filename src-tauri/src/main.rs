#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    #[cfg(windows)]
    if let Some(index) = args.iter().position(|argument| argument == "--wait-pid") {
        if let Some(process_id) = args
            .get(index + 1)
            .and_then(|value| value.parse::<u32>().ok())
        {
            key_shanren_lib::wait_for_process_exit(process_id);
            key_shanren_lib::run_after_restart();
            return;
        }
    }
    key_shanren_lib::run()
}
