const express = require('express'); // 引入 express 套件，用來建立網頁伺服器與提供 public 靜態檔案
const http = require('http'); // 引入 Node.js 內建 http 模組，供 Socket.io 綁定同一個伺服器埠號
const path = require('path'); // 引入 Node.js 內建 path 模組，用來安全組合檔案與資料夾路徑
const { Server } = require('socket.io'); // 引入 socket.io 的 Server 類別，建立即時雙向通訊

const app = express(); // 建立 express 應用程式物件
const server = http.createServer(app); // 建立 HTTP 伺服器並交由 express 處理一般 HTTP 請求

const PORT = Number(process.env.PORT) || 3000; // 讀取環境變數 PORT，未設定時預設為 3000
const TEACHER_KEY = process.env.TEACHER_KEY || ''; // 讀取老師重置關卡用的環境變數密碼
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN || ''; // 讀取允許跨網域連線的來源網址（例如 GitHub Pages 網址）

// 將 ALLOW_ORIGIN 依逗號拆分為多個網址並去除前後空白
const allowedOrigins = ALLOW_ORIGIN
  .split(',') // 以逗號分隔多個來源網址
  .map((item) => item.trim()) // 清除每個網址前後多餘空白
  .filter(Boolean); // 濾除空字串

// 建立 Socket.io 伺服器實例並設定 CORS 跨網域允許清單
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true); // 沒有 Origin 標頭（如非瀏覽器或同源工具）直接允許
      if (allowedOrigins.length === 0) return callback(null, true); // 若未設定 ALLOW_ORIGIN，預設允許所有來源方便測試
      if (allowedOrigins.includes(origin)) return callback(null, true); // 若來源在允許清單內，允許跨網域連線
      return callback(new Error('Origin not allowed by CORS')); // 不在允許清單內則拒絕連線
    },
    methods: ['GET', 'POST'], // 允許的 HTTP 請求方法
  },
});

const publicDir = path.join(__dirname, 'public'); // 取得專案根目錄下 public 資料夾的絕對路徑
app.use(express.static(publicDir)); // 使用 express.static 提供 public 資料夾內的網頁與 3D 靜態資源

const players = new Map(); // 使用 Map 在記憶體中儲存所有線上玩家資料（key 為 socket.id）
let roundStartTime = Date.now(); // 記錄目前這一局開始的伺服器時間（毫秒時間戳記）
let completedCount = 0; // 記錄目前這一局已有幾位玩家六題全對（用於產生完成順序名次）

// 輔助函式：檢查值是否為有限數字（排除 NaN、Infinity 與非數值型別）
function isValidNumber(value) {
  return typeof value === 'number' && Number.isFinite(value); // 回傳是否為合法有限數字
}

// 輔助函式：將數值限制在 [min, max] 區間內，若不合法則回傳 fallback 預設值
function clampRange(value, min, max, fallback) {
  if (!isValidNumber(value)) return fallback; // 非有限數字時回傳 fallback
  if (value < min) return min; // 小於最小值時夾限為 min
  if (value > max) return max; // 大於最大值時夾限為 max
  return value; // 數值在合法範圍內則直接回傳
}

// 輔助函式：驗證並清理暱稱，最多保留 12 個字元
function sanitizeNickname(rawNickname) {
  if (typeof rawNickname !== 'string') return '玩家'; // 非字串輸入時使用預設暱稱
  const cleaned = rawNickname.trim().replace(/\s+/g, ' '); // 去除首尾空白並將連續空白合併為一格
  const chars = Array.from(cleaned); // 轉為 Unicode 字元陣列，避免中文字或 Emoji 被半截斷
  const sliced = chars.slice(0, 12).join(''); // 嚴格限制最多 12 個字元
  return sliced.length > 0 ? sliced : '玩家'; // 若處理後為空字串則回傳預設暱稱
}

// 輔助函式：依目前記憶體中的玩家資料排序並產生排行榜陣列
function buildRankList() {
  const list = Array.from(players.values()).map((p) => ({
    id: p.id, // 玩家 Socket ID
    nickname: p.nickname, // 玩家暱稱
    characterId: p.characterId, // 角色編號
    correctCount: p.correctCount, // 答對題數（0 ~ 6）
    firstTryCorrectCount: p.firstTryCorrectCount, // 第一次就答對題數（0 ~ 6）
    completed: p.completed, // 是否已完成六題全對
    finishOrder: p.finishOrder, // 六題全對的完成順序（1、2、3...；未完成為 null）
    elapsedMs: p.elapsedMs, // 從開局到六題全對的伺服器耗時（毫秒；未完成為 null）
  }));

  list.sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? -1 : 1; // 已完成六題全對的玩家排在未完成玩家之前
    }
    if (a.completed && b.completed) {
      return (a.finishOrder ?? Number.MAX_SAFE_INTEGER) - (b.finishOrder ?? Number.MAX_SAFE_INTEGER); // 都完成時依完成順序由小到大排列
    }
    if (b.correctCount !== a.correctCount) {
      return b.correctCount - a.correctCount; // 未完成時依答對題數由多到少排列
    }
    if (b.firstTryCorrectCount !== a.firstTryCorrectCount) {
      return b.firstTryCorrectCount - a.firstTryCorrectCount; // 答對題數相同時，依第一次就答對題數由多到少排列
    }
    return a.nickname.localeCompare(b.nickname, 'zh-Hant'); // 其餘條件相同時依繁體中文暱稱排序
  });

  return list; // 回傳排序後的排行榜陣列
}

// 輔助函式：只要排行榜有變化，就向所有連線玩家廣播 rank 事件
function broadcastRank() {
  io.emit('rank', {
    rankings: buildRankList(), // 最新記憶體排行榜資料
    roundStartTime, // 本局伺服器開始時間
    serverTime: Date.now(), // 廣播當下的伺服器時間
  });
}

// 監聽新的 Socket.io 連線
io.on('connection', (socket) => {
  // 建立該連線玩家的初始狀態並存入記憶體 Map
  players.set(socket.id, {
    id: socket.id, // 連線 ID
    nickname: `玩家_${socket.id.slice(0, 4)}`, // 預設暱稱
    characterId: 0, // 預設角色編號
    x: 0, // 3D 場景 X 座標
    z: 0, // 3D 場景 Z 座標
    facing: 0, // 3D 場景面向角度（或弧度）
    correctCount: 0, // 答對題數
    firstTryCorrectCount: 0, // 第一次就答對題數
    completed: false, // 是否六題全對
    finishOrder: null, // 完成順序
    elapsedMs: null, // 完成用時（毫秒）
  });

  // 處理玩家送出的 join 事件（暱稱、角色編號）
  socket.on('join', (data = {}) => {
    const player = players.get(socket.id); // 取得目前玩家資料
    if (!player) return; // 若玩家不存在則返回

    const payload = data && typeof data === 'object' ? data : {}; // 確保 payload 為物件
    player.nickname = sanitizeNickname(payload.nickname); // 檢查並限制暱稱最多 12 個字
    player.characterId = Math.floor(clampRange(payload.characterId, 0, 50, 0)); // 檢查角色編號範圍（0 ~ 50 的整數）

    socket.emit('joined', {
      id: player.id, // 回傳自己的 ID
      nickname: player.nickname, // 回傳驗證後的暱稱
      characterId: player.characterId, // 回傳驗證後的角色編號
      roundStartTime, // 回傳本局開始時間
    });

    broadcastRank(); // 玩家加入後排行榜有變化，廣播 rank
  });

  // 處理玩家送出的 move 事件（x、z、面向）
  socket.on('move', (data = {}) => {
    const player = players.get(socket.id); // 取得目前玩家資料
    if (!player) return; // 若玩家不存在則返回

    const payload = data && typeof data === 'object' ? data : {}; // 確保 payload 為物件
    player.x = clampRange(payload.x, -2000, 2000, player.x); // 檢查 3D 場景 x 座標範圍（-2000 ~ 2000）
    player.z = clampRange(payload.z, -2000, 2000, player.z); // 檢查 3D 場景 z 座標範圍（-2000 ~ 2000）

    const rawFacing = payload.facing !== undefined ? payload.facing : payload.rotation; // 支援 facing 或 rotation 欄位名稱
    player.facing = clampRange(rawFacing, -360, 360, player.facing); // 檢查面向數值範圍（-360 ~ 360）
  });

  // 處理玩家送出的 progress 事件（答對題數、第一次就答對題數）
  socket.on('progress', (data = {}) => {
    const player = players.get(socket.id); // 取得目前玩家資料
    if (!player) return; // 若玩家不存在則返回

    const payload = data && typeof data === 'object' ? data : {}; // 確保 payload 為物件
    const nextCorrect = Math.floor(clampRange(payload.correctCount, 0, 6, player.correctCount)); // 限制答對題數在 0 ~ 6 之間
    const nextFirstTryRaw = Math.floor(clampRange(payload.firstTryCorrectCount, 0, 6, player.firstTryCorrectCount)); // 限制第一次就答對題數在 0 ~ 6 之間
    const nextFirstTry = Math.min(nextFirstTryRaw, nextCorrect); // 第一次就答對題數不可大於總答對題數

    player.correctCount = nextCorrect; // 更新答對題數
    player.firstTryCorrectCount = nextFirstTry; // 更新第一次就答對題數

    // 當六題全對且尚未結算完成紀錄時，使用「伺服器的時間」記錄完成順序與用時
    if (player.correctCount >= 6 && !player.completed) {
      const serverNow = Date.now(); // 取得伺服器當下時間戳記（毫秒）
      completedCount += 1; // 累加完成順序名次
      player.completed = true; // 標記為已完成六題全對
      player.finishOrder = completedCount; // 記錄完成順序
      player.elapsedMs = Math.max(0, serverNow - roundStartTime); // 以伺服器時間計算總用時（毫秒）
    }

    broadcastRank(); // 答題進度或完成狀態有變化，廣播 rank
  });

  // 處理老師送出的 reset 事件，必須附上正確的 TEACHER_KEY 密碼才能清空開新一局
  socket.on('reset', (data = {}) => {
    const payload = typeof data === 'string'
      ? { key: data } // 若直接傳入字串密碼，轉為 { key } 物件
      : (data && typeof data === 'object' ? data : {}); // 否則確保為物件

    const inputKey = typeof payload.key === 'string'
      ? payload.key
      : (typeof payload.password === 'string' ? payload.password : ''); // 支援 key 或 password 欄位

    if (!TEACHER_KEY || inputKey !== TEACHER_KEY) {
      socket.emit('resetDenied', { message: '密碼錯誤或未設定 TEACHER_KEY，無法重置' }); // 驗證失敗時通知送出者
      return; // 終止重置，不清空任何資料
    }

    roundStartTime = Date.now(); // 以伺服器時間重新設定新一局起算時間
    completedCount = 0; // 重置本局完成人數計數

    // 清空所有玩家的作答與完成紀錄，準備開始新一局
    for (const player of players.values()) {
      player.correctCount = 0; // 清空答對題數
      player.firstTryCorrectCount = 0; // 清空第一次就答對題數
      player.completed = false; // 重置六題全對狀態
      player.finishOrder = null; // 清空完成順序
      player.elapsedMs = null; // 清空完成用時
    }

    socket.emit('resetSuccess', { message: '已清空紀錄並開啟新一局', roundStartTime }); // 通知老師重置成功
    io.emit('gameReset', { roundStartTime }); // 通知所有線上玩家新一局已開始
    broadcastRank(); // 排行榜已重置，廣播最新 rank
  });

  // 處理玩家斷線事件
  socket.on('disconnect', () => {
    players.delete(socket.id); // 從記憶體 Map 中移除離線玩家
    broadcastRank(); // 線上玩家或排行榜有變化，廣播 rank
  });
});

// 每 0.1 秒（100 毫秒）將所有玩家目前位置廣播給所有連線玩家
setInterval(() => {
  const allPositions = Array.from(players.values()).map((p) => ({
    id: p.id, // 玩家 ID
    nickname: p.nickname, // 玩家暱稱
    characterId: p.characterId, // 角色編號
    x: p.x, // 3D X 座標
    z: p.z, // 3D Z 座標
    facing: p.facing, // 3D 面向
  }));

  io.emit('positions', allPositions); // 廣播所有玩家的位置
}, 100); // 每 100 毫秒執行一次（即 0.1 秒）

// 啟動伺服器並監聽指定埠號
server.listen(PORT, () => {
  console.log(`3D 多人遊戲伺服器已啟動，監聽埠號 ${PORT}`); // 印出伺服器啟動提示
});