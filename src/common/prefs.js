/** 阅读相关设置的共用选项与存储键，保证阅读页、字体设置、阅读设置三处一致 */

export const FONT_MODES = [
  { name: '小', scale: 0.88 },
  { name: '中', scale: 1.0 },
  { name: '大', scale: 1.16 }
]

/** 字体明暗：从纯白到接近黑色的灰色 5 档，仅影响正文/标题/表格/时钟颜色 */
export const BRIGHT_PRESETS = [
  { name: '白', color: '#FFFFFF' },
  { name: '亮灰', color: '#D1D1D6' },
  { name: '中灰', color: '#AEAEB2' },
  { name: '暗灰', color: '#7C7C80' },
  { name: '深灰', color: '#48484A' }
]

/** 与 5 档字体明暗对应的彩色文字色板：保留色相，随明暗档位逐级变暗 */
export const BRIGHT_PALETTES = [
  { blue: '#0A84FF', cyan: '#64D2FF', green: '#30D158' }, // 白
  { blue: '#086ACC', cyan: '#50A8CC', green: '#26A746' }, // 亮灰
  { blue: '#06529E', cyan: '#3E829E', green: '#1E8237' }, // 中灰
  { blue: '#04376B', cyan: '#2A586B', green: '#145825' }, // 暗灰
  { blue: '#032445', cyan: '#1B3945', green: '#0D3818' }  // 深灰
]

/** 阅读页息屏时长：5 个常用预设 + 跟随系统（ms 为 0 表示不调用系统接口） */
export const SCREEN_OFF_PRESETS = [
  { name: '15秒', ms: 15000 },
  { name: '30秒', ms: 30000 },
  { name: '1分钟', ms: 60000 },
  { name: '2分钟', ms: 120000 },
  { name: '5分钟', ms: 300000 },
  { name: '跟随系统', ms: 0 }
]

export const KEY_FONT = 'md_font'
export const KEY_PREF = 'md_pref'
export const KEY_BRIGHT = 'md_font_bright'
export const KEY_SCREEN_OFF = 'md_screen_off'
export const KEY_SHOW_CLOCK = 'md_show_clock'
