use crate::astrobox::psys_host::{
    self, device, dialog, interconnect, register, thirdpartyapp, timer, ui,
};
use crate::logger;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};

const APP_PACKAGE: &str = "io.github.yoser_s.md_reader";
const APP_LABEL: &str = "「MD阅读」";
const HANDSHAKE_TAG: &str = "__hs__";
const FILE_TAG: &str = "file";
/// 每块字符数，与手表端 src/utils/mdReceiver.js 的约定保持一致
const CHUNK_CHARS: usize = 3072;
/// 手表端最多接收 64 块
const MAX_CHUNKS: usize = 64;
const MAX_CHARS: usize = CHUNK_CHARS * MAX_CHUNKS;
const CLIENT_VERSION: u64 = 1;

const EVENT_PICK_FILE: &str = "pick_file";
const EVENT_SEND_FILE: &str = "send_file";
const EVENT_CANCEL_SEND: &str = "cancel_send";
const EVENT_TOGGLE_LOGS: &str = "toggle_logs";
const EVENT_TOGGLE_SUPPORT: &str = "toggle_support";

const TIMER_HIDE_MESSAGE: &str = "md_timer_hide_message";
const TIMER_START_HANDSHAKE: &str = "md_timer_start_handshake";
const TIMER_HANDSHAKE_RETRY: &str = "md_timer_handshake_retry";
const TIMER_HANDSHAKE_TIMEOUT: &str = "md_timer_handshake_timeout";
const TIMER_SEND_BEGIN: &str = "md_timer_send_begin";
const TIMER_RESPONSE_TIMEOUT: &str = "md_timer_response_timeout";

const START_HANDSHAKE_DELAY_MS: u64 = 900;
const HANDSHAKE_RETRY_MS: u64 = 2000;
const HANDSHAKE_TIMEOUT_MS: u64 = 15000;
const BEGIN_DELAY_MS: u64 = 700;
const RESPONSE_TIMEOUT_MS: u64 = 12000;
const HIDE_MESSAGE_MS: u64 = 4000;

#[derive(Clone, Copy, PartialEq)]
enum StatusTone {
    Neutral,
    Success,
    Error,
}

struct TransferState {
    /// 对应传输的唯一编号，用于过滤跨传输的残留定时器事件
    txn: u64,
    device_addr: String,
    file_name: String,
    text: String,
    total_chunks: usize,
    boundaries: Vec<usize>,
    current_chunk: usize,
    pending_start: bool,
    handshake_complete: bool,
}

impl TransferState {
    fn chunk(&self, index: usize) -> Option<&str> {
        if index >= self.total_chunks {
            return None;
        }
        let start = *self.boundaries.get(index)?;
        let end = *self.boundaries.get(index + 1)?;
        self.text.get(start..end)
    }
}

struct UiState {
    root_element_id: Option<String>,
    file_name: Option<String>,
    file_size_bytes: usize,
    file_chars: usize,
    file_text: Option<String>,
    show_logs: bool,
    show_support: bool,
    progress: f32,
    status_message: Option<String>,
    status_tone: StatusTone,
    is_sending: bool,
    transfer: Option<TransferState>,
    transfer_seq: u64,
    resp_seq: u64,
    current_resp_seq: Option<u64>,
    start_handshake_timer_id: Option<u64>,
    handshake_timer_id: Option<u64>,
    retry_timer_id: Option<u64>,
    begin_timer_id: Option<u64>,
    response_timer_id: Option<u64>,
    hide_message_timer_id: Option<u64>,
}

static UI_STATE: OnceLock<Mutex<UiState>> = OnceLock::new();
/// 赞赏码按需生成一次 data URI（图片已压缩为 240x240 索引色 PNG，约 9KB）
static SUPPORT_QR_URI: OnceLock<String> = OnceLock::new();
/// 最近日志（同时输出到 host stdout 和插件界面底部，方便手机端截图排查）
const MAX_UI_LOG_LINES: usize = 22;
static UI_LOG_LINES: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();

fn ui_log_lines() -> &'static Mutex<VecDeque<String>> {
    UI_LOG_LINES.get_or_init(|| Mutex::new(VecDeque::new()))
}

/// 写日志：既输出到 AstroBox 日志，也追加到界面日志区并立即重绘。
/// 注意：只能在未持有 UI_STATE 锁时调用。
pub fn log(msg: &str) {
    logger::log(msg);
    {
        let mut lines = ui_log_lines().lock().unwrap_or_else(|p| p.into_inner());
        lines.push_back(msg.to_string());
        while lines.len() > MAX_UI_LOG_LINES {
            lines.pop_front();
        }
    }
    render_from_state();
}

fn ui_state() -> &'static Mutex<UiState> {
    UI_STATE.get_or_init(|| {
        Mutex::new(UiState {
            root_element_id: None,
            file_name: None,
            file_size_bytes: 0,
            file_chars: 0,
            file_text: None,
            show_logs: false,
            show_support: false,
            progress: 0.0,
            status_message: None,
            status_tone: StatusTone::Neutral,
            is_sending: false,
            transfer: None,
            transfer_seq: 0,
            resp_seq: 0,
            current_resp_seq: None,
            start_handshake_timer_id: None,
            handshake_timer_id: None,
            retry_timer_id: None,
            begin_timer_id: None,
            response_timer_id: None,
            hide_message_timer_id: None,
        })
    })
}

fn set_timeout_timer(delay_ms: u64, payload: &str) -> u64 {
    wit_bindgen::block_on(async { timer::set_timeout(delay_ms, payload).await })
}

fn clear_timer_slot(slot: &mut Option<u64>) {
    if let Some(id) = slot.take() {
        let _ = wit_bindgen::block_on(async { timer::clear_timer(id).await });
    }
}

impl UiState {
    fn clear_hide_timer(&mut self) {
        clear_timer_slot(&mut self.hide_message_timer_id);
    }

    fn clear_response_timer(&mut self) {
        clear_timer_slot(&mut self.response_timer_id);
        self.current_resp_seq = None;
    }

    fn clear_transfer_timers(&mut self) {
        clear_timer_slot(&mut self.start_handshake_timer_id);
        clear_timer_slot(&mut self.handshake_timer_id);
        clear_timer_slot(&mut self.retry_timer_id);
        clear_timer_slot(&mut self.begin_timer_id);
        clear_timer_slot(&mut self.response_timer_id);
        self.current_resp_seq = None;
    }

    fn set_status(&mut self, message: &str, tone: StatusTone, auto_hide: bool) {
        self.status_message = Some(message.to_string());
        self.status_tone = tone;
        self.clear_hide_timer();
        if auto_hide {
            let id = set_timeout_timer(HIDE_MESSAGE_MS, TIMER_HIDE_MESSAGE);
            self.hide_message_timer_id = Some(id);
        }
    }

    fn finish_transfer(&mut self, clear_progress: bool) {
        self.is_sending = false;
        self.transfer = None;
        if clear_progress {
            self.progress = 0.0;
        }
        self.clear_transfer_timers();
    }
}

pub fn ui_event_processor(evtype: ui::Event, event: &str, _event_payload: &str) {
    if let ui::Event::Click = evtype {
        match event {
            EVENT_PICK_FILE => handle_pick_file(),
            EVENT_SEND_FILE => handle_send_file(),
            EVENT_CANCEL_SEND => handle_cancel_send(),
            EVENT_TOGGLE_LOGS => handle_toggle_logs(),
            EVENT_TOGGLE_SUPPORT => handle_toggle_support(),
            _ => {}
        }
    }
}

pub fn handle_timer_event(event_payload: &str) {
    let payload = extract_payload_text(event_payload);
    let mut parts = payload.split(':');
    let name = parts.next().unwrap_or("");
    let gen_id = parts.next().and_then(|v| v.parse::<u64>().ok());
    let sub_id = parts.next().and_then(|v| v.parse::<u64>().ok());

    match name {
        TIMER_HIDE_MESSAGE => {
            let should_render = {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                s.status_message = None;
                s.status_tone = StatusTone::Neutral;
                s.hide_message_timer_id = None;
                s.root_element_id.is_some()
            };
            if should_render {
                render_from_state();
            }
        }
        TIMER_RESPONSE_TIMEOUT => {
            let Some(gen_id) = gen_id else { return };
            let expired = {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                let is_current = s.is_sending
                    && s.transfer.as_ref().map(|t| t.txn == gen_id).unwrap_or(false)
                    && s.current_resp_seq == sub_id;
                if is_current {
                    s.response_timer_id = None;
                    s.current_resp_seq = None;
                }
                is_current
            };
            if expired {
                fail_transfer("手表响应超时，传输中断，请重试");
            }
        }
        TIMER_START_HANDSHAKE => {
            let Some(gen_id) = gen_id else { return };
            let device_addr = {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                s.start_handshake_timer_id = None;
                let Some(t) = s.transfer.as_ref() else {
                    return;
                };
                if !s.is_sending || t.txn != gen_id {
                    return;
                }
                t.device_addr.clone()
            };
            log("开始握手（__hs__ count=0）");
            {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                clear_timer_slot(&mut s.handshake_timer_id);
                clear_timer_slot(&mut s.retry_timer_id);
                let timeout_id = set_timeout_timer(
                    HANDSHAKE_TIMEOUT_MS,
                    &format!("{}:{}", TIMER_HANDSHAKE_TIMEOUT, gen_id),
                );
                s.handshake_timer_id = Some(timeout_id);
                let retry_id = set_timeout_timer(
                    HANDSHAKE_RETRY_MS,
                    &format!("{}:{}", TIMER_HANDSHAKE_RETRY, gen_id),
                );
                s.retry_timer_id = Some(retry_id);
            }
            send_handshake_message(&device_addr, 0);
        }
        TIMER_HANDSHAKE_RETRY => {
            let Some(gen_id) = gen_id else { return };
            let device_addr = {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                s.retry_timer_id = None;
                let Some(t) = s.transfer.as_ref() else {
                    return;
                };
                if !s.is_sending || t.txn != gen_id || t.handshake_complete {
                    return;
                }
                let device_addr = t.device_addr.clone();
                let retry_id = set_timeout_timer(
                    HANDSHAKE_RETRY_MS,
                    &format!("{}:{}", TIMER_HANDSHAKE_RETRY, gen_id),
                );
                s.retry_timer_id = Some(retry_id);
                device_addr
            };
            log("握手重试（__hs__ count=0）");
            send_handshake_message(&device_addr, 0);
        }
        TIMER_HANDSHAKE_TIMEOUT => {
            let Some(gen_id) = gen_id else { return };
            let timed_out = {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                s.handshake_timer_id = None;
                let Some(t) = s.transfer.as_ref() else {
                    return;
                };
                s.is_sending && t.txn == gen_id && !t.handshake_complete
            };
            if timed_out {
                fail_transfer("连接超时：请确认手表端「MD阅读」已打开并在手机附近");
            }
        }
        TIMER_SEND_BEGIN => {
            let Some(gen_id) = gen_id else { return };
            log(&format!("send_begin 定时器触发 txn={}", gen_id));
            let (device_addr, file_name, total_chunks, total_chars) = {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                s.begin_timer_id = None;
                let Some(t) = s.transfer.as_ref() else {
                    return;
                };
                if !s.is_sending || t.txn != gen_id || !t.handshake_complete {
                    return;
                }
                (
                    t.device_addr.clone(),
                    t.file_name.clone(),
                    t.total_chunks,
                    t.text.chars().count(),
                )
            };
            {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                if let Some(t) = s.transfer.as_mut() {
                    t.pending_start = false;
                }
                s.set_status("等待手表确认接收...", StatusTone::Neutral, false);
            }
            log(&format!(
                "发送 begin: name={} total={} chars={}",
                file_name, total_chunks, total_chars
            ));
            let message = json!({
                "tag": FILE_TAG,
                "stat": "begin",
                "name": file_name,
                "total": total_chunks,
                "chars": total_chars,
            });
            if send_interconnect_message(&device_addr, &message.to_string()) {
                schedule_response_timeout(gen_id);
                render_from_state();
            } else {
                fail_transfer("发送失败，请重试");
            }
        }
        _ => {}
    }
}

pub fn handle_interconnect_message(event_payload: &str) {
    let payload = extract_payload_text(event_payload);
    let Ok(message) = serde_json::from_str::<Value>(&payload) else {
        log(&format!("无法解析互联消息: {}", payload));
        return;
    };

    let tag = message.get("tag").and_then(|v| v.as_str()).unwrap_or("");
    match tag {
        HANDSHAKE_TAG => handle_handshake_message(&message),
        FILE_TAG => handle_file_message(&message),
        _ => log(&format!("忽略未知 tag 的互联消息: {}", payload)),
    }
}

fn handle_toggle_logs() {
    let should_render = {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        s.show_logs = !s.show_logs;
        s.root_element_id.is_some()
    };
    if should_render {
        render_from_state();
    }
}

fn handle_toggle_support() {
    let should_render = {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        s.show_support = !s.show_support;
        s.root_element_id.is_some()
    };
    if should_render {
        render_from_state();
    }
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(b2 & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn support_qr_data_uri() -> &'static str {
    SUPPORT_QR_URI.get_or_init(|| {
        format!(
            "data:image/png;base64,{}",
            base64_encode(include_bytes!("../assets/support_qr.png"))
        )
    })
}

fn handle_pick_file() {
    let busy = {
        let guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.is_sending
    };
    if busy {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.set_status("正在发送中，无法更换文件", StatusTone::Error, true);
        drop(guard);
        render_from_state();
        return;
    }

    let pick_result = wit_bindgen::block_on(async {
        let pick_config = dialog::PickConfig {
            read: true,
            copy_to: None,
        };
        let filter_config = dialog::FilterConfig {
            multiple: false,
            extensions: vec![],
            default_directory: "".to_string(),
            default_file_name: "".to_string(),
        };
        dialog::pick_file(&pick_config, &filter_config).await
    });

    // 用户取消选择时，宿主返回 name = "" 且 data = []
    if pick_result.name.is_empty() && pick_result.data.is_empty() {
        log("用户取消了选择文件");
        return;
    }

    if pick_result.data.len() > 1024 * 1024 {
        {
            let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
            guard.set_status("文件过大：单篇最多约 19.6 万字符（约 500KB）", StatusTone::Error, true);
        }
        render_from_state();
        return;
    }

    let text = match String::from_utf8(pick_result.data) {
        Ok(text) => text,
        Err(_) => {
            {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                guard.set_status("文件不是 UTF-8 文本，无法发送", StatusTone::Error, true);
            }
            render_from_state();
            return;
        }
    };
    let text = match text.strip_prefix('\u{feff}') {
        Some(stripped) => stripped.to_string(),
        None => text,
    };

    let chars = text.chars().count();
    if chars == 0 {
        {
            let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
            guard.set_status("文件内容为空，无法发送", StatusTone::Error, true);
        }
        render_from_state();
        return;
    }
    if chars > MAX_CHARS {
        {
            let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
            let msg = format!(
                "文档过长（{} 字符），单篇最多 {} 字符（约 500KB）",
                chars, MAX_CHARS
            );
            guard.set_status(&msg, StatusTone::Error, true);
        }
        render_from_state();
        return;
    }

    let display_name = file_basename(&pick_result.name);
    log(&format!(
        "已选择文件: {}（{} 字符，{}）",
        display_name,
        chars,
        format_bytes(text.len())
    ));

    {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        s.file_name = Some(display_name);
        s.file_size_bytes = text.len();
        s.file_chars = chars;
        s.file_text = Some(text);
        s.progress = 0.0;
        s.status_message = None;
        s.status_tone = StatusTone::Neutral;
        s.clear_hide_timer();
        s.transfer = None;
        s.is_sending = false;
        s.clear_transfer_timers();
    }
    render_from_state();
}

fn handle_send_file() {
    let data = {
        let guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        if guard.is_sending {
            return;
        }
        match (&guard.file_name, &guard.file_text) {
            (Some(name), Some(text)) => Some((name.clone(), text.clone())),
            _ => None,
        }
    };
    let Some((file_name, file_text)) = data else {
        {
            let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
            guard.set_status("请先选择 .md 文件", StatusTone::Error, true);
        }
        render_from_state();
        return;
    };
    log(&format!("点击发送: {}", file_name));

    {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        s.is_sending = true;
        s.progress = 0.0;
        s.set_status("正在准备发送...", StatusTone::Neutral, false);
    }
    render_from_state();

    let device_addr = match get_device_addr() {
        Ok(addr) => addr,
        Err(msg) => {
            fail_transfer(&msg);
            return;
        }
    };
    log(&format!("设备: {}", device_addr));

    let app = match get_app_info(&device_addr) {
        Ok(app) => app,
        Err(msg) => {
            fail_transfer(&msg);
            return;
        }
    };
    log(&format!("应用: {}", app.app_name));

    if wit_bindgen::block_on(async {
        register::register_interconnect_recv(&device_addr, APP_PACKAGE).await
    })
    .is_err()
    {
        // 参考喵喵电子书同步器：注册失败不直接终止，继续尝试；若收不到消息会由握手超时给出提示
        log("注册互联接收失败(继续尝试)");
    } else {
        log("已注册互联接收");
    }

    {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.set_status("正在启动手表端「MD阅读」...", StatusTone::Neutral, false);
    }
    render_from_state();

    let mut launched = wit_bindgen::block_on(async {
        thirdpartyapp::launch_qa(&device_addr, &app, "pages/push").await
    })
    .is_ok();
    if launched {
        log("启动 pages/push 成功");
    } else {
        log("启动 pages/push 失败，尝试 /index");
        // 兼容不同宿主版本对 page-name 格式的处理（喵喵电子书同步器使用 "/index"）
        launched = wit_bindgen::block_on(async {
            thirdpartyapp::launch_qa(&device_addr, &app, "/index").await
        })
        .is_ok();
        if launched {
            log("启动 /index 成功");
        }
    }
    if !launched {
        fail_transfer("启动手表端「MD阅读」失败，请确认已安装该应用");
        return;
    }

    let txn = {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        let transfer = match build_transfer_state(
            device_addr.clone(),
            file_name.clone(),
            file_text,
            s.transfer_seq + 1,
        ) {
            Ok(t) => t,
            Err(msg) => {
                drop(guard);
                fail_transfer(&msg);
                return;
            }
        };
        s.transfer_seq += 1;
        let txn = transfer.txn;
        s.transfer = Some(transfer);
        s.set_status("已启动手表端，等待连接...", StatusTone::Neutral, false);
        let start_id = set_timeout_timer(
            START_HANDSHAKE_DELAY_MS,
            &format!("{}:{}", TIMER_START_HANDSHAKE, txn),
        );
        s.start_handshake_timer_id = Some(start_id);
        txn
    };
    let _ = txn;
    log("已拉起手表端，等待握手");
    render_from_state();
}

fn handle_cancel_send() {
    let device_addr = {
        let guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        if !guard.is_sending {
            return;
        }
        guard
            .transfer
            .as_ref()
            .map(|transfer| transfer.device_addr.clone())
    };

    if let Some(device_addr) = device_addr {
        let message = json!({
            "tag": FILE_TAG,
            "stat": "cancel",
        });
        send_interconnect_message(&device_addr, &message.to_string());
    }

    {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        s.set_status("已取消发送", StatusTone::Neutral, true);
        s.finish_transfer(true);
    }
    render_from_state();
}

fn handle_handshake_message(message: &Value) {
    let count = message.get("count").and_then(|v| v.as_u64()).unwrap_or(0) as usize;

    let (device_addr, should_reply, should_begin, begin_gen) = {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        if !s.is_sending {
            return;
        }
        let Some(t) = s.transfer.as_mut() else {
            return;
        };
        if count > 0 {
            t.handshake_complete = true;
        }
        let should_begin = t.pending_start && t.handshake_complete;
        if should_begin {
            t.pending_start = false;
        }
        let device_addr = t.device_addr.clone();
        let begin_gen = t.txn;
        let should_reply = count < 2;
        if count > 0 {
            clear_timer_slot(&mut s.start_handshake_timer_id);
            clear_timer_slot(&mut s.handshake_timer_id);
            clear_timer_slot(&mut s.retry_timer_id);
        }
        (device_addr, should_reply, should_begin, begin_gen)
    };
    log(&format!(
        "收握手 count={} 回复={} 开始发送={}",
        count, should_reply, should_begin
    ));

    if should_reply {
        send_handshake_message(&device_addr, count + 1);
    }

    if should_begin {
        log("握手成功，准备发送文档");
        {
            let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
            let s = &mut *guard;
            s.set_status("已连接，准备发送文档...", StatusTone::Neutral, false);
            clear_timer_slot(&mut s.begin_timer_id);
            let begin_id = set_timeout_timer(
                BEGIN_DELAY_MS,
                &format!("{}:{}", TIMER_SEND_BEGIN, begin_gen),
            );
            s.begin_timer_id = Some(begin_id);
        }
        render_from_state();
    }
}

fn handle_file_message(message: &Value) {
    let active = {
        let guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.is_sending && guard.transfer.is_some()
    };
    if !active {
        log("收到 file 消息，但当前没有进行中的传输，已忽略");
        return;
    }

    let payload = match message.get("data") {
        Some(v) if v.is_object() => v,
        _ => message,
    };
    let message_type = payload.get("type").and_then(|v| v.as_str()).unwrap_or("");

    match message_type {
        "ready" => {
            log("手表已确认，开始发送分块");
            send_next_chunk(0);
        }
        "next" => {
            let index = payload.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            log(&format!("手表请求下一块 index={}", index));
            send_next_chunk(index);
        }
        "done" => {
            let name = payload
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let chars = payload.get("chars").and_then(|v| v.as_u64()).unwrap_or(0);
            log(&format!("同步完成: {}（{} 字符）", name, chars));
            {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                if !s.is_sending {
                    return;
                }
                s.progress = 1.0;
                let msg = if name.is_empty() {
                    "发送成功".to_string()
                } else {
                    format!("发送成功：{}", name)
                };
                s.set_status(&msg, StatusTone::Success, false);
                s.finish_transfer(false);
            }
            render_from_state();
        }
        "cancelled" => {
            {
                let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
                let s = &mut *guard;
                if !s.is_sending {
                    return;
                }
                s.set_status("手表端已取消接收", StatusTone::Neutral, true);
                s.finish_transfer(true);
            }
            render_from_state();
        }
        "error" => {
            let msg = payload
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("未知错误");
            let index = payload.get("index").and_then(|v| v.as_u64());
            log(&format!("手表端报错: {} (index={:?})", msg, index));
            fail_transfer(&format!("手表端出错：{}", msg));
        }
        other => log(&format!("忽略未知 file 消息类型: {}", other)),
    }
}

fn send_next_chunk(index: usize) {
    let prepared = {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        if !s.is_sending {
            return;
        }
        let (txn, device_addr, total, chunk_opt) = match s.transfer.as_ref() {
            Some(t) => (
                t.txn,
                t.device_addr.clone(),
                t.total_chunks,
                if index < t.total_chunks {
                    t.chunk(index).map(|c| c.to_string())
                } else {
                    None
                },
            ),
            None => return,
        };
        if index >= total {
            return;
        }
        let Some(chunk) = chunk_opt else {
            s.set_status("分块失败", StatusTone::Error, true);
            s.finish_transfer(true);
            drop(guard);
            render_from_state();
            return;
        };
        if let Some(t) = s.transfer.as_mut() {
            t.current_chunk = index;
        }
        let progress = (index + 1) as f32 / total as f32;
        s.progress = progress.clamp(0.0, 1.0);
        let status = format!(
            "发送中 {}%（{}/{} 块）",
            (progress * 100.0).round() as u32,
            index + 1,
            total
        );
        s.set_status(&status, StatusTone::Neutral, false);
        (txn, device_addr, chunk, index, total)
    };
    let (txn, device_addr, chunk, index, total) = prepared;
    let chars = chunk.chars().count();
    let message = json!({
        "tag": FILE_TAG,
        "stat": "chunk",
        "index": index,
        "text": chunk,
    });
    let ok = send_interconnect_message(&device_addr, &message.to_string());
    log(&format!(
        "chunk {}/{}（{}字）发送{}",
        index + 1,
        total,
        chars,
        if ok { "成功" } else { "失败" }
    ));
    if ok {
        schedule_response_timeout(txn);
    } else {
        fail_transfer("发送失败，请重试");
    }
}

fn schedule_response_timeout(gen_id: u64) {
    let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
    let s = &mut *guard;
    s.clear_response_timer();
    s.resp_seq = s.resp_seq.wrapping_add(1);
    let seq = s.resp_seq;
    s.current_resp_seq = Some(seq);
    let payload = format!("{}:{}:{}", TIMER_RESPONSE_TIMEOUT, gen_id, seq);
    let id = set_timeout_timer(RESPONSE_TIMEOUT_MS, &payload);
    s.response_timer_id = Some(id);
}

fn send_handshake_message(device_addr: &str, count: usize) {
    let message = json!({
        "tag": HANDSHAKE_TAG,
        "count": count,
        "version": CLIENT_VERSION,
    });
    let _ = send_interconnect_message(device_addr, &message.to_string());
}

fn send_interconnect_message(device_addr: &str, payload: &str) -> bool {
    wit_bindgen::block_on(async {
        interconnect::send_qaic_message(device_addr, APP_PACKAGE, payload).await
    })
    .is_ok()
}

fn get_device_addr() -> Result<String, String> {
    let devices = wit_bindgen::block_on(async { device::get_connected_device_list().await });
    devices
        .first()
        .map(|device| device.addr.clone())
        .ok_or_else(|| "未找到已连接的设备，请先在 AstroBox 中连接手表".to_string())
}

fn get_app_info(device_addr: &str) -> Result<thirdpartyapp::AppInfo, String> {
    let app_list =
        wit_bindgen::block_on(async { thirdpartyapp::get_thirdparty_app_list(device_addr).await });
    let apps = app_list.map_err(|_| "获取手表应用列表失败，请确认手表已连接".to_string())?;
    apps.into_iter()
        .find(|app| app.package_name == APP_PACKAGE)
        .ok_or_else(|| {
            format!(
                "未在手表上找到{}，请先安装 {}",
                APP_LABEL, APP_PACKAGE
            )
        })
}

fn fail_transfer(message: &str) {
    log(&format!("发送失败: {}", message));
    {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        let s = &mut *guard;
        s.set_status(message, StatusTone::Error, true);
        s.finish_transfer(true);
    }
    render_from_state();
}

fn build_transfer_state(
    device_addr: String,
    file_name: String,
    text: String,
    txn: u64,
) -> Result<TransferState, String> {
    let total_chars = text.chars().count();
    if total_chars == 0 {
        return Err("文件内容为空".to_string());
    }
    if total_chars > MAX_CHARS {
        return Err(format!(
            "文档过长（{} 字符），单篇最多 {} 字符（约 500KB）",
            total_chars, MAX_CHARS
        ));
    }
    let total_chunks = (total_chars + CHUNK_CHARS - 1) / CHUNK_CHARS;
    if total_chunks == 0 || total_chunks > MAX_CHUNKS {
        return Err("文档分块数量无效".to_string());
    }
    let boundaries = build_boundaries(&text, CHUNK_CHARS, total_chunks);
    Ok(TransferState {
        txn,
        device_addr,
        file_name,
        text,
        total_chunks,
        boundaries,
        current_chunk: 0,
        pending_start: true,
        handshake_complete: false,
    })
}

fn build_boundaries(text: &str, chunk_size_chars: usize, total_chunks: usize) -> Vec<usize> {
    let mut boundaries = Vec::with_capacity(total_chunks + 1);
    boundaries.push(0);
    let mut count = 0usize;
    for (idx, _) in text.char_indices() {
        if count > 0 && count % chunk_size_chars == 0 && boundaries.len() <= total_chunks - 1 {
            boundaries.push(idx);
        }
        count += 1;
    }
    boundaries.push(text.len());
    while boundaries.len() < total_chunks + 1 {
        boundaries.push(text.len());
    }
    boundaries.truncate(total_chunks + 1);
    boundaries
}

fn file_basename(raw: &str) -> String {
    let normalized = raw.replace('\\', "/");
    let base = normalized.rsplit('/').next().unwrap_or("").trim();
    if base.is_empty() {
        "未命名.md".to_string()
    } else {
        base.to_string()
    }
}

fn extract_payload_text(payload: &str) -> String {
    if let Ok(json) = serde_json::from_str::<Value>(payload) {
        if let Some(text) = json.get("payloadText").and_then(|v| v.as_str()) {
            return text.to_string();
        }
        if let Some(payload_value) = json.get("payload") {
            if let Some(text) = payload_value.as_str() {
                return text.to_string();
            }
            return payload_value.to_string();
        }
    }
    payload.to_string()
}

fn format_bytes(bytes: usize) -> String {
    if bytes < 1024 {
        return format!("{} B", bytes);
    }
    let kb = bytes as f64 / 1024.0;
    if kb < 1024.0 {
        return format!("{:.1} KB", kb);
    }
    format!("{:.2} MB", kb / 1024.0)
}

fn build_main_ui(state: &UiState) -> ui::Element {
    // AstroBox 宿主为深色界面：沿用 Vela 深色卡片 + 蓝色主按钮，所有按钮显式指定文字颜色
    const GRAY: &str = "#8E8E93";
    const SECOND: &str = "#AEAEB2";
    const WHITE: &str = "#FFFFFF";
    const BLUE: &str = "#0A84FF";
    const GREEN: &str = "#30D158";
    const RED: &str = "#FF453A";
    const CARD: &str = "#1C1C1E";
    const LINE: &str = "#2C2C2E";
    const BTN: &str = "#2C2C2E";

    // 状态行：彩色圆点 + 状态文字（宿主已显示插件标题，这里不再重复标题）
    let (tone_color, label_color, status_text) = match &state.status_message {
        Some(msg) => (
            match state.status_tone {
                StatusTone::Success => GREEN,
                StatusTone::Error => RED,
                StatusTone::Neutral => BLUE,
            },
            match state.status_tone {
                StatusTone::Success => GREEN,
                StatusTone::Error => RED,
                StatusTone::Neutral => WHITE,
            },
            msg.clone(),
        ),
        None => (GRAY, SECOND, "准备就绪".to_string()),
    };
    let status_dot = ui::Element::new(ui::ElementType::Div, None)
        .bg(tone_color)
        .width(8)
        .height(8)
        .radius(4)
        .margin_right(8);
    let status_label = ui::Element::new(ui::ElementType::P, Some(status_text.as_str()))
        .size(14)
        .text_color(label_color);
    let status_row = ui::Element::new(ui::ElementType::Div, None)
        .flex()
        .flex_direction(ui::FlexDirection::Row)
        .align_center()
        .margin_bottom(12)
        .child(status_dot)
        .child(status_label);

    // 文档卡片
    let file_label = ui::Element::new(ui::ElementType::P, Some("已选文档"))
        .size(11)
        .text_color(GRAY)
        .margin_bottom(6);
    let (file_name_text, file_meta_text) = match &state.file_name {
        Some(name) => (
            name.clone(),
            format!(
                "{} · {} 字符",
                format_bytes(state.file_size_bytes),
                state.file_chars
            ),
        ),
        None => (
            "尚未选择文件".to_string(),
            "支持 Markdown / 纯文本（.md / .txt）".to_string(),
        ),
    };
    let file_name = ui::Element::new(ui::ElementType::P, Some(file_name_text.as_str()))
        .size(16)
        .text_color(WHITE)
        .margin_bottom(3);
    let file_meta = ui::Element::new(ui::ElementType::P, Some(file_meta_text.as_str()))
        .size(11)
        .text_color(GRAY);

    // 选择 / 更换文件按钮：深灰次要按钮
    let pick_label = if state.file_text.is_some() {
        "更换文件"
    } else {
        "选择文件"
    };
    let mut pick_button = ui::Element::new(ui::ElementType::Button, Some(pick_label))
        .bg(if state.is_sending { CARD } else { BTN })
        .text_color(if state.is_sending { "#636366" } else { WHITE })
        .width_full()
        .height(42)
        .radius(12)
        .margin_top(12)
        .on(ui::Event::Click, EVENT_PICK_FILE);
    if state.is_sending {
        pick_button = pick_button.disabled();
    }

    let mut file_card = ui::Element::new(ui::ElementType::Div, None)
        .flex()
        .flex_direction(ui::FlexDirection::Column)
        .padding(14)
        .bg(CARD)
        .border(1, LINE)
        .radius(16)
        .width_full()
        .margin_bottom(10)
        .child(file_label)
        .child(file_name)
        .child(file_meta);

    // 进度条只在发送中出现，空闲时不显示灰条
    if state.is_sending || state.progress > 0.0 {
        let track_width = 260.0;
        let progress_width = if state.progress <= 0.0 {
            0
        } else {
            ((state.progress.clamp(0.0, 1.0) * track_width).round() as u32).max(2)
        };
        let progress_fill = ui::Element::new(ui::ElementType::Div, None)
            .bg(BLUE)
            .height(6)
            .width(progress_width)
            .radius(3)
            .transition("width 200ms ease");
        let progress_bar = ui::Element::new(ui::ElementType::Div, None)
            .bg(LINE)
            .radius(3)
            .width(track_width as u32)
            .height(6)
            .margin_top(12)
            .child(progress_fill);
        file_card = file_card.child(progress_bar);
    }
    file_card = file_card.child(pick_button);

    // 主按钮：蓝色发送；禁用状态用暗蓝底而非整块半透明
    let send_enabled = !state.is_sending && state.file_text.is_some();
    let mut send_button = ui::Element::new(ui::ElementType::Button, Some("发送到手表"))
        .bg(if send_enabled { BLUE } else { "#16324F" })
        .text_color(if send_enabled { WHITE } else { "#7AA7D9" })
        .width_full()
        .height(46)
        .radius(14)
        .margin_bottom(8)
        .on(ui::Event::Click, EVENT_SEND_FILE);
    if !send_enabled {
        send_button = send_button.disabled();
    }

    let mut root = ui::Element::new(ui::ElementType::Div, None)
        .flex()
        .flex_direction(ui::FlexDirection::Column)
        .padding(0)
        .padding_left(16)
        .padding_right(16)
        .padding_top(4)
        .padding_bottom(24)
        .width_full()
        .child(status_row)
        .child(file_card)
        .child(send_button);

    if state.is_sending {
        let cancel_button = ui::Element::new(ui::ElementType::Button, Some("取消发送"))
            .bg(BTN)
            .text_color(WHITE)
            .width_full()
            .height(40)
            .radius(12)
            .margin_bottom(8)
            .on(ui::Event::Click, EVENT_CANCEL_SEND);
        root = root.child(cancel_button);
    }

    // 运行日志默认折叠，使用与卡片一致的深色描边按钮
    let log_toggle_label = if state.show_logs {
        "收起运行日志"
    } else {
        "查看运行日志"
    };
    let log_toggle_text = ui::Element::new(ui::ElementType::P, Some(log_toggle_label))
        .size(12)
        .text_color(BLUE);
    let log_toggle = ui::Element::new(ui::ElementType::Div, None)
        .flex()
        .flex_direction(ui::FlexDirection::Row)
        .align_center()
        .justify_center()
        .bg(CARD)
        .border(1, LINE)
        .height(38)
        .radius(12)
        .width_full()
        .margin_top(2)
        .on(ui::Event::Click, EVENT_TOGGLE_LOGS)
        .child(log_toggle_text);
    root = root.child(log_toggle);

    if state.show_logs {
        let log_lines: Vec<String> = {
            let lines = ui_log_lines().lock().unwrap_or_else(|p| p.into_inner());
            lines.iter().cloned().collect()
        };
        let log_title = ui::Element::new(ui::ElementType::P, Some("运行日志"))
            .size(11)
            .text_color(GRAY)
            .margin_bottom(4);
        let mut log_card = ui::Element::new(ui::ElementType::Div, None)
            .flex()
            .flex_direction(ui::FlexDirection::Column)
            .padding(12)
            .bg(CARD)
            .border(1, LINE)
            .radius(14)
            .width_full()
            .margin_top(8)
            .child(log_title);
        if log_lines.is_empty() {
            log_card = log_card.child(
                ui::Element::new(ui::ElementType::P, Some("暂无日志"))
                    .size(10)
                    .text_color(GRAY),
            );
        } else {
            for line in &log_lines {
                log_card = log_card.child(
                    ui::Element::new(ui::ElementType::P, Some(line.as_str()))
                        .size(10)
                        .text_color(SECOND)
                        .margin_bottom(1),
                );
            }
        }
        root = root.child(log_card);
    }

    // 底部不显眼的灰色下划线「支持作者」链接，点击展开/收起赞赏码
    let support_text = ui::Element::new(ui::ElementType::P, Some("支持作者"))
        .size(11)
        .text_color("#636366");
    let support_line = ui::Element::new(ui::ElementType::Div, None)
        .bg("#636366")
        .width(42)
        .height(1)
        .radius(1)
        .margin_top(2);
    let support_toggle = ui::Element::new(ui::ElementType::Div, None)
        .flex()
        .flex_direction(ui::FlexDirection::Column)
        .align_center()
        .justify_center()
        .margin_top(14)
        .on(ui::Event::Click, EVENT_TOGGLE_SUPPORT)
        .child(support_text)
        .child(support_line);
    root = root.child(support_toggle);

    if state.show_support {
        let qr_image = ui::Element::new(ui::ElementType::Image, Some(support_qr_data_uri()))
            .width(190)
            .height(190)
            .radius(12);
        let qr_caption = ui::Element::new(ui::ElementType::P, Some("请作者喝杯柠檬水"))
            .size(11)
            .text_color(GRAY)
            .margin_top(6);
        let support_card = ui::Element::new(ui::ElementType::Div, None)
            .flex()
            .flex_direction(ui::FlexDirection::Column)
            .align_center()
            .justify_center()
            .padding(12)
            .bg(CARD)
            .border(1, LINE)
            .radius(16)
            .width_full()
            .margin_top(8)
            .child(qr_image)
            .child(qr_caption);
        root = root.child(support_card);
    }
    root
}

pub fn render_main_ui(element_id: &str) {
    let ui = {
        let mut guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        guard.root_element_id = Some(element_id.to_string());
        build_main_ui(&guard)
    };
    psys_host::ui::render(element_id, ui);
}

fn render_from_state() {
    let (root_id, ui) = {
        let guard = ui_state().lock().unwrap_or_else(|p| p.into_inner());
        (guard.root_element_id.clone(), build_main_ui(&guard))
    };
    if let Some(root_id) = root_id {
        psys_host::ui::render(&root_id, ui);
    }
}
