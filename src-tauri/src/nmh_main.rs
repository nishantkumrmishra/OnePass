use std::io::{self, Read, Write};
use std::time::Duration;

const MAX_FRAME_BYTES: usize = 16 * 1024 * 1024;

#[cfg(target_os = "windows")]
fn read_exact_or_eof(r: &mut impl Read, buf: &mut [u8]) -> io::Result<bool> {
    let mut off = 0;
    while off < buf.len() {
        let n = r.read(&mut buf[off..])?;
        if n == 0 {
            if off == 0 {
                return Ok(false);
            }
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Unexpected EOF reading frame",
            ));
        }
        off += n;
    }
    Ok(true)
}

#[cfg(target_os = "windows")]
fn connect_pipe_if_running() -> Result<std::fs::File, String> {
    use std::fs::OpenOptions;

    const PIPE_PATH: &str = r"\\.\pipe\OnePassVaultBridge";

    if let Ok(file) = OpenOptions::new().read(true).write(true).open(PIPE_PATH) {
        return Ok(file);
    }

    // Brief retry in case Desktop is currently starting up
    for _ in 0..3 {
        std::thread::sleep(Duration::from_millis(35));
        if let Ok(file) = OpenOptions::new().read(true).write(true).open(PIPE_PATH) {
            return Ok(file);
        }
    }

    Err("DESKTOP_OFFLINE".to_string())
}

#[cfg(target_os = "windows")]
fn extract_request_id(raw: &[u8]) -> String {
    serde_json::from_slice::<serde_json::Value>(raw)
        .ok()
        .and_then(|v| v.get("id").and_then(|s| s.as_str()).map(str::to_string))
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn run_host() {
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    let mut pipe: Option<std::fs::File> = None;

    let mut len_buf = [0u8; 4];
    loop {
        match read_exact_or_eof(&mut stdin, &mut len_buf) {
            Ok(true) => {}
            Ok(false) | Err(_) => break,
        }

        let len = u32::from_le_bytes(len_buf) as usize;
        if len == 0 || len > MAX_FRAME_BYTES {
            break;
        }

        let mut msg = vec![0u8; len];
        if !read_exact_or_eof(&mut stdin, &mut msg).unwrap_or(false) {
            break;
        }

        let req_id = extract_request_id(&msg);
        let response_bytes: Vec<u8> = match exchange_with_pipe(&mut pipe, &msg) {
            Ok(bytes) => bytes,
            Err(_) => {
                pipe = None;
                match exchange_with_pipe(&mut pipe, &msg) {
                    Ok(bytes) => bytes,
                    Err(err) => serde_json::to_vec(&serde_json::json!({
                        "id": req_id,
                        "ok": false,
                        "error": err,
                    }))
                    .unwrap_or_default(),
                }
            }
        };

        if response_bytes.is_empty() || response_bytes.len() > MAX_FRAME_BYTES {
            continue;
        }
        let out_len = (response_bytes.len() as u32).to_le_bytes();
        if stdout.write_all(&out_len).is_err()
            || stdout.write_all(&response_bytes).is_err()
            || stdout.flush().is_err()
        {
            break;
        }
    }
}

#[cfg(target_os = "windows")]
fn exchange_with_pipe(pipe: &mut Option<std::fs::File>, msg: &[u8]) -> Result<Vec<u8>, String> {
    if pipe.is_none() {
        *pipe = Some(connect_pipe_if_running()?);
    }
    let handle = pipe.as_mut().ok_or_else(|| "Pipe closed".to_string())?;
    let len_bytes = (msg.len() as u32).to_le_bytes();
    handle
        .write_all(&len_bytes)
        .and_then(|_| handle.write_all(msg))
        .and_then(|_| handle.flush())
        .map_err(|e| format!("Failed writing to OnePass Desktop pipe: {e}"))?;

    let mut resp_len_buf = [0u8; 4];
    if !read_exact_or_eof(handle, &mut resp_len_buf)
        .map_err(|e| format!("Failed reading length from OnePass Desktop pipe: {e}"))?
    {
        return Err("DESKTOP_OFFLINE".to_string());
    }
    let resp_len = u32::from_le_bytes(resp_len_buf) as usize;
    if resp_len == 0 || resp_len > MAX_FRAME_BYTES {
        return Err("Invalid response size from OnePass Desktop.".to_string());
    }
    let mut resp_buf = vec![0u8; resp_len];
    if !read_exact_or_eof(handle, &mut resp_buf)
        .map_err(|e| format!("Failed reading payload from OnePass Desktop pipe: {e}"))?
    {
        return Err("DESKTOP_OFFLINE".to_string());
    }
    Ok(resp_buf)
}

fn main() {
    #[cfg(target_os = "windows")]
    run_host();
}
