// ========================================================
// 🌸 櫻花溫泉古鎮（Sakura Onsen Village）＋ 多人連線整合版
// 支援標準 p5.js 環境，若未載入 Three.js 會自動動態載入
// 內建：
//   1. 探索前角色建立系統（自訂名字、髮型、髮色、和服色、腰帶色、頭飾、隨行寵物 + 3D即時預覽）
//   2. 透視俯視攝影機（滑鼠上下 90°～15° 俯角、按住左鍵拖曳旋轉＋調俯角）
//   3. 白天 / 夜晚模式（按 N 鍵 或 點擊右上角按鈕切換）
//   4. 六座浮島探索 + 各島巡邏路人 NPC + 每島 3 則小知識（每 7 秒自動輪播，或按 K / 空白鍵切換）
//   5. 各島選擇題挑戰（答對 +50 金幣、回報 progress）+ 溫泉古鎮商店（兌換特殊服裝與手持道具）
//   6. Socket.io 多人連線：join、move（每 0.1s）、positions、progress、rank、reset
// ========================================================

// ==================== 多人連線狀態 ====================
// 若與伺服器同源可直接用 ''；若前端在 GitHub Pages 且後端在別處，請改成 'https://你的後端網址'
const MULTIPLAYER_SERVER_URL = window.location.protocol === 'file:' ? 'http://localhost:3000' : '';
const socket = typeof window.io === 'function'
  ? (MULTIPLAYER_SERVER_URL ? window.io(MULTIPLAYER_SERVER_URL) : window.io())
  : null;

let mySocketId = null;
let lastMoveSentAt = 0;
const MOVE_SEND_INTERVAL_MS = 100; // 每 0.1 秒送出一次 move
let firstAttemptedIslandNos = new Set(); // 記錄每座島是否已經有過作答嘗試（用來算「第一次就答對題數」）
let leaderboardRows = []; // 伺服器廣播的排行榜列表
let roundElapsedSec = null; // 若自己六題全對，記錄伺服器回傳的耗時（秒）
let myFinishOrder = null; // 伺服器回傳的完成名次
let teacherResetKey = ''; // 老師輸入的重置密碼
let multiplayerNotice = ''; // 連線或重置提示訊息

const remotePlayerEntries = new Map(); // socketId -> { id, nickname, characterId, x, z, facing, mesh }

let sceneReady = false;
let gameStarted = false;
let scene, camera, renderer, sun, hemiLight, playerLight;
let camDistance = 44;     // 透視攝影機與角色的距離
let pitchDeg = 45;        // 目前俯視角度（90° = 正上方，15° = 較平斜角）
let yawDeg = 45;          // 攝影機水平方位角（度）
const MIN_PITCH = 15;
const MAX_PITCH = 90;
let isNight = false;

// 滑鼠拖曳狀態（同時控制水平旋轉與俯角調整）
let isLeftDragging = false;
let dragMoved = false;
let lastDragX = 0;
let lastDragY = 0;

// 小知識輪播狀態
let activeIslandNo = null;
let triviaIndex = 0;
let triviaTimer = 0;
const TRIVIA_INTERVAL = 7.0;

// 金幣、答題與商店狀態
let playerCoins = 50; // 初始贈送 50 旅費金幣
let currentModalMode = null; // 'quiz' | 'shop' | null
let quizFeedback = '';
let quizFeedbackOk = false;

// 商店商品清單（特殊服裝 & 手持道具）
const SHOP_ITEMS = [
  {
    id: 'outfit_gold',
    category: 'outfit',
    name: '👘 黃金錦繡和服',
    price: 80,
    desc: '華麗金黃織錦搭配深墨腰帶的祭典華服',
    kimonoHex: 0xffb703,
    obiHex: 0x2b2d42,
    owned: false
  },
  {
    id: 'outfit_sakura',
    category: 'outfit',
    name: '🌸 櫻吹雪限定振袖',
    price: 100,
    desc: '淡粉櫻花色振袖與朱紅腰帶，散發春日氣息',
    kimonoHex: 0xffadc6,
    obiHex: 0xd9381e,
    owned: false
  },
  {
    id: 'outfit_night',
    category: 'outfit',
    name: '🌌 星空夜祭羽織',
    price: 120,
    desc: '深邃夜空靛藍搭配金月腰帶的高雅禮服',
    kimonoHex: 0x1d3557,
    obiHex: 0xffd166,
    owned: false
  },
  {
    id: 'prop_dango',
    category: 'prop',
    propType: 'dango',
    name: '🍡 三色花見糰子',
    price: 50,
    desc: '粉、白、綠三色日式串糰子，邊逛邊吃超幸福',
    owned: false
  },
  {
    id: 'prop_lantern',
    category: 'prop',
    propType: 'lantern',
    name: '🏮 手提暖光燈籠',
    price: 60,
    desc: '精緻和紙手提燈籠，夜晚散發溫柔金光',
    owned: false
  },
  {
    id: 'prop_matcha',
    category: 'prop',
    propType: 'matcha',
    name: '🍵 宇治抹茶碗',
    price: 60,
    desc: '竹林茶屋特製陶碗，盛滿翠綠芳香抹茶',
    owned: false
  },
  {
    id: 'prop_fan',
    category: 'prop',
    propType: 'fan',
    name: '🪭 朱紅金紋摺扇',
    price: 70,
    desc: '典雅和風摺扇，舉手投足盡顯風雅',
    owned: false
  }
];

// 角色自訂設定與選項表
const HAIR_STYLES = [
  { id: 'bun',      label: '丸子頭' },
  { id: 'twin',     label: '雙馬尾' },
  { id: 'ponytail', label: '武士馬尾' },
  { id: 'bob',      label: '俏麗短髮' }
];

const HEAD_ACCESSORIES = [
  { id: 'none',   label: '無頭飾' },
  { id: 'sakura', label: '🌸 櫻花髮飾' },
  { id: 'fox',    label: '🦊 狐狸面具' },
  { id: 'hat',    label: '👒 竹編斗笠' }
];

const PET_OPTIONS = [
  { id: 'none',  label: '不帶寵物' },
  { id: 'shiba', label: '🐕 柴犬小柴' },
  { id: 'cat',   label: '🐈 三花貓咪' },
  { id: 'fox',   label: '🦊 稻荷小狐' }
];

const HAIR_COLORS = [
  { name: '墨黑', hex: 0x1d1e22, css: '#1d1e22' },
  { name: '栗棕', hex: 0x5c3a21, css: '#5c3a21' },
  { name: '櫻粉', hex: 0xf48fb1, css: '#f48fb1' },
  { name: '銀白', hex: 0xe2e8f0, css: '#e2e8f0' },
  { name: '靛藍', hex: 0x2b4c7e, css: '#2b4c7e' }
];

const KIMONO_COLORS = [
  { name: '緋紅', hex: 0xe63946, css: '#e63946' },
  { name: '晴藍', hex: 0x457b9d, css: '#457b9d' },
  { name: '抹茶', hex: 0x52b788, css: '#52b788' },
  { name: '藤紫', hex: 0x8338ec, css: '#8338ec' },
  { name: '蜜柑', hex: 0xf4a261, css: '#f4a261' },
  { name: '櫻粉', hex: 0xff8fa3, css: '#ff8fa3' }
];

const OBI_COLORS = [
  { name: '金黃', hex: 0xffd166, css: '#ffd166' },
  { name: '雪白', hex: 0xf8f9fa, css: '#f8f9fa' },
  { name: '朱紅', hex: 0xd9381e, css: '#d9381e' },
  { name: '青綠', hex: 0x2a9d8f, css: '#2a9d8f' },
  { name: '墨黑', hex: 0x2b2d42, css: '#2b2d42' }
];

const playerConfig = {
  name: '旅人小櫻',
  hairStyle: 'bun',
  accessory: 'sakura',
  pet: 'shiba',
  hairColorIdx: 0,
  kimonoColorIdx: 0,
  obiColorIdx: 0,
  specialOutfitId: null, // 若穿戴商店特殊服裝則記錄其 id
  equippedProp: null     // 'dango' | 'lantern' | 'matcha' | 'fan' | null
};

let creatorOverlay = null;
let creatorNameInput = null;
let modalOverlay = null;
let modalBody = null;

// 白天與夜晚光線參數設定
const DAY_LIGHT = {
  bg: 0xe8cfd4,
  sunColor: 0xffe8d6,
  sunIntensity: 0.78,
  hemiSky: 0xf7e6ea,
  hemiGround: 0x8da37c,
  hemiIntensity: 0.75
};

const NIGHT_LIGHT = {
  bg: 0x10152b,
  sunColor: 0x8ecae6,
  sunIntensity: 0.25,
  hemiSky: 0x4a6fa5,
  hemiGround: 0x1b263b,
  hemiIntensity: 0.5
};

// 調色盤
const C = {
  water: 0x56a3a6,
  grass: 0x8fb369,
  stone: 0xd8d5db,
  wood: 0x6b4423,
  woodLight: 0xa67c52,
  torii: 0xd9381e,
  sakura: [0xffb7c5, 0xffccd5, 0xff8fa3],
  maple: [0xe63946, 0xf77f00, 0xd62828],
  gold: 0xffd166,
  dark: 0x2b2d42
};

const walkRects = [];
const blockRects = [];
const blockCircles = [];
const walkers = [];
const lanternLights = [];
const houseWindows = [];
const sakuraPetals = [];
const nightStars = [];

// 右上角功能按鈕區域（含商店、日夜、換裝、老師 Reset）
const modeBtn = { x: 0, y: 0, w: 186, h: 26 };
const shopBtn = { x: 0, y: 0, w: 186, h: 26 };
const editCharBtn = { x: 0, y: 0, w: 186, h: 24 };
const resetKeyBtn = { x: 0, y: 0, w: 90, h: 24 };
const resetSendBtn = { x: 0, y: 0, w: 90, h: 24 };
// 底部小知識卡片內的「答題賺金幣」按鈕區域
const quizTriggerBtn = { x: 0, y: 0, w: 146, h: 26 };

let player;
let playerPet = null;
let targetPos = null;
let raycaster, mouseNDC, groundPlane;

// 六座小島設定（每座小島各有 3 則專屬小知識 + 1 題選擇題挑戰）
const platforms = [
  {
    no: '01',
    name: '鳥居參道',
    x: 0, z: 0, w: 16, d: 14,
    top: 'stone',
    trivias: [
      '鳥居（Torii）是神社與參道的結界象徵，區分神明居住的聖域與人間俗世，進入前通常會先微微鞠躬致意。',
      '傳統鳥居常塗成鮮豔的朱紅色，一方面象徵太陽與生命力，另一方面古代硃砂含有水銀成分，具備防蟲防腐的實用功能。',
      '走在日本神社參道時，傳統習慣是靠左右兩側行走，將正中央的「正中」留給神明通行。'
    ],
    quiz: {
      question: '走在日本神社的參道時，傳統上應該走在哪裡比較有禮貌？',
      options: ['A. 正中央（正中）', 'B. 左右兩側', 'C. 鳥居柱子上'],
      answerIdx: 1,
      reward: 50,
      solved: false,
      firstTrySolved: false
    }
  },
  {
    no: '02',
    name: '櫻花庭園',
    x: -21, z: 1, w: 14, d: 14,
    top: 'grass',
    trivias: [
      '櫻花花瓣尖端通常有小小的「缺刻」，這也是分辨櫻花與梅花、桃花（花瓣圓潤或尖細）最直觀的特徵之一。',
      '日本最常見的「染井吉野櫻」是人工培育的園藝品種，由於無法靠種子繁殖，全世界的染井吉野櫻幾乎都是透過嫁接複製而來。',
      '「櫻吹雪」指的是櫻花盛開後隨風大片飄落的景象，當花瓣落滿水面時則被浪漫地稱為「花筏」。'
    ],
    quiz: {
      question: '分辨櫻花與梅花、桃花花瓣時，櫻花花瓣尖端有什麼明顯特徵？',
      options: ['A. 小小的缺刻', 'B. 鋸齒狀長刺', 'C. 完全正圓形'],
      answerIdx: 0,
      reward: 50,
      solved: false,
      firstTrySolved: false
    }
  },
  {
    no: '03',
    name: '百年湯屋',
    x: 1, z: -19, w: 16, d: 10,
    top: 'wood',
    trivias: [
      '溫泉水溫通常高於當地年平均氣溫，水中溶解的硫磺、碳酸氫鈉或氯化物等礦物質，會讓泉水呈現清澈、乳白或淡綠色。',
      '「碳酸氫鈉泉」能軟化皮膚老廢角質，洗後皮膚滑潤，因此常被稱為「美人湯」。',
      '進入日本溫泉池前，需先在淋浴區將身體沖洗乾淨，且毛巾不可浸入大浴池水中，可折好放在頭頂或池邊。'
    ],
    quiz: {
      question: '哪一種泉質因為能軟化皮膚角質、洗後滑潤而被稱為「美人湯」？',
      options: ['A. 碳酸氫鈉泉', 'B. 海水冷泉', 'C. 純蒸餾水'],
      answerIdx: 0,
      reward: 50,
      solved: false,
      firstTrySolved: false
    }
  },
  {
    no: '04',
    name: '竹林茶屋',
    x: 20, z: -2, w: 12, d: 16,
    top: 'grass',
    trivias: [
      '竹子在植物分類上屬於禾本科草本植物而非樹木，生長速度極快，部分品種一天就能長高數十公分。',
      '竹林地下的「竹鞭（地下莖）」彼此相連形成網絡，能緊緊抓牢土壤，因此在山坡地具有極佳的水土保持效果。',
      '日式茶屋常在竹林旁供應抹茶與和菓子，因為茶點微甜能中和抹茶的微苦，讓茶香在口中更顯回甘。'
    ],
    quiz: {
      question: '竹子在植物學分類上其實屬於哪一類植物？',
      options: ['A. 針葉喬木', 'B. 禾本科草本植物', 'C. 蕨類植物'],
      answerIdx: 1,
      reward: 50,
      solved: false,
      firstTrySolved: false
    }
  },
  {
    no: '05',
    name: '燈籠祈願島',
    x: -2, z: 18, w: 14, d: 12,
    top: 'stone',
    trivias: [
      '日本神社的「繪馬」起源於古代獻祭真馬祈雨或祈福的習俗，後來演變成在五角形木牌上寫下心願掛在祈願架上。',
      '石燈籠最初是為了在夜間照亮參道與佛寺前庭而設，後來也成為日式庭園中不可或缺的造景藝術。',
      '參拜祈願時常見「二拜、二拍手、一拜」的禮節，拍手聲象徵喚醒神明並展現誠心。'
    ],
    quiz: {
      question: '日本神社常見的「繪馬」通常是什麼形狀的木牌？',
      options: ['A. 五角形', 'B. 圓球形', 'C. 八角星形'],
      answerIdx: 0,
      reward: 50,
      solved: false,
      firstTrySolved: false
    }
  },
  {
    no: '06',
    name: '楓葉足湯島',
    x: -21, z: 18, w: 14, d: 12,
    top: 'wood',
    trivias: [
      '泡「足湯」只需浸泡腳踝至小腿，就能透過溫熱促進末梢血液循環並溫暖全身，且不像全身泡湯容易造成心肺負擔或頭暈。',
      '秋天楓葉轉紅是因為氣溫下降後，葉片中的葉綠素逐漸分解，原本被掩蓋的類胡蘿蔔素與新合成的「花青素」顯現出來。',
      '泡完足湯後建議立刻用乾毛巾擦乾雙腳並穿上襪子保暖，避免水分蒸發帶走熱量而著涼。'
    ],
    quiz: {
      question: '秋天楓葉轉紅，主要是因為葉片中葉綠素分解並新合成了哪種色素？',
      options: ['A. 葉黃素', 'B. 花青素', 'C. 黑色素'],
      answerIdx: 1,
      reward: 50,
      solved: false,
      firstTrySolved: false
    }
  }
];

const stamps = [
  { id: 0, no: '01', title: '朱紅大鳥居',   desc: '穿過鳥居參道，祈求旅途平安！',         x: 0,   z: 3.5,   collected: false, mesh: null },
  { id: 1, no: '02', title: '滿開櫻花林',   desc: '漫天飛舞的櫻花花瓣真浪漫。',           x: -21, z: 2,     collected: false, mesh: null },
  { id: 2, no: '03', title: '秘湯溫泉館',   desc: '泡個暖呼呼的露天溫泉消除疲勞。',       x: 1,   z: -16.5, collected: false, mesh: null },
  { id: 3, no: '04', title: '靜謐竹林茶屋', desc: '按 N 鍵切換夜晚點亮石燈籠！',         x: 20,  z: -1,    collected: false, mesh: null },
  { id: 4, no: '05', title: '燈籠祈願島',   desc: '在祈願亭掛上心願，迎向好運。',       x: -2,  z: 15.5,  collected: false, mesh: null },
  { id: 5, no: '06', title: '楓葉足湯島',   desc: '坐在木池邊泡足湯，欣賞紅楓搖曳。',   x: -21, z: 15.5,  collected: false, mesh: null }
];

// --------------------------------------------------------
// 多人連線 Socket.io 事件綁定與輔助函式
// --------------------------------------------------------
function emitPlayerJoin() {
  if (!socket || !socket.connected) return;
  const cleanNick = Array.from((playerConfig.name || '旅人小櫻').trim()).slice(0, 12).join('') || '旅人小櫻';
  socket.emit('join', {
    nickname: cleanNick,
    characterId: playerConfig.kimonoColorIdx
  });
}

function emitPlayerMoveIfNeeded(force = false) {
  if (!socket || !socket.connected || !player || !sceneReady) return;
  const now = millis();
  if (!force && now - lastMoveSentAt < MOVE_SEND_INTERVAL_MS) return;
  lastMoveSentAt = now;
  socket.emit('move', {
    x: Number(player.position.x.toFixed(2)),
    z: Number(player.position.z.toFixed(2)),
    facing: Number(player.rotation.y.toFixed(3))
  });
}

function emitProgressUpdate() {
  if (!socket || !socket.connected) return;
  const correctCount = platforms.filter(p => p.quiz && p.quiz.solved).length;
  const firstTryCorrectCount = platforms.filter(p => p.quiz && p.quiz.solved && p.quiz.firstTrySolved).length;
  socket.emit('progress', {
    correctCount,
    firstTryCorrectCount
  });
}

function syncRemotePlayersScene(dt) {
  if (!sceneReady || !scene) return;
  const currentIds = new Set();

  for (const [id, entry] of remotePlayerEntries.entries()) {
    if (id === mySocketId) {
      if (entry.mesh) {
        scene.remove(entry.mesh);
        entry.mesh = null;
      }
      continue;
    }
    currentIds.add(id);

    if (!entry.mesh) {
      const charIdx = Math.abs(Number(entry.characterId) || 0) % KIMONO_COLORS.length;
      const obiIdx = charIdx % OBI_COLORS.length;
      entry.mesh = makeChibi({
        kimono: KIMONO_COLORS[charIdx].hex,
        obi: OBI_COLORS[obiIdx].hex,
        hair: HAIR_COLORS[charIdx % HAIR_COLORS.length].hex,
        hairStyle: HAIR_STYLES[charIdx % HAIR_STYLES.length].id,
        accessory: 'none',
        prop: null
      });
      entry.mesh.position.set(entry.x || 0, 0, entry.z || 0);
    }

    const prevX = entry.mesh.position.x;
    const prevZ = entry.mesh.position.z;
    const targetX = typeof entry.x === 'number' ? entry.x : prevX;
    const targetZ = typeof entry.z === 'number' ? entry.z : prevZ;
    const lerpFactor = Math.min(1, dt * 12);

    entry.mesh.position.x = prevX + (targetX - prevX) * lerpFactor;
    entry.mesh.position.z = prevZ + (targetZ - prevZ) * lerpFactor;
    if (typeof entry.facing === 'number') {
      entry.mesh.rotation.y = entry.facing;
    }

    const movedDist = Math.hypot(entry.mesh.position.x - prevX, entry.mesh.position.z - prevZ);
    animateWalk(entry.mesh, movedDist > 0.004 ? 0.9 : 0, dt);
  }

  for (const [id, entry] of remotePlayerEntries.entries()) {
    if (!currentIds.has(id) && entry.mesh) {
      scene.remove(entry.mesh);
      entry.mesh = null;
    }
  }
}

function applyRoundResetFromServer() {
  for (const pf of platforms) {
    if (pf.quiz) {
      pf.quiz.solved = false;
      pf.quiz.firstTrySolved = false;
    }
  }
  firstAttemptedIslandNos.clear();
  for (const st of stamps) {
    st.collected = false;
    if (st.mesh) st.mesh.material.color.setHex(C.torii);
  }
  playerCoins = 50;
  roundElapsedSec = null;
  myFinishOrder = null;
  targetPos = null;
  closeModal();

  if (player) {
    player.position.set(0, 0, 5.2);
    player.rotation.y = Math.PI;
    emitPlayerMoveIfNeeded(true);
  }
}

if (socket) {
  socket.on('connect', () => {
    mySocketId = socket.id;
    multiplayerNotice = '已連線至多人伺服器';
    if (gameStarted) {
      emitPlayerJoin();
      emitPlayerMoveIfNeeded(true);
      emitProgressUpdate();
    }
  });

  socket.on('disconnect', () => {
    multiplayerNotice = '已與伺服器斷線';
  });

  // 每 0.1 秒接收所有玩家位置
  socket.on('positions', (list) => {
    if (!Array.isArray(list)) return;
    const seen = new Set();
    for (const item of list) {
      if (!item || !item.id || item.id === mySocketId) continue;
      seen.add(item.id);
      const existing = remotePlayerEntries.get(item.id);
      if (existing) {
        existing.nickname = item.nickname;
        existing.characterId = item.characterId;
        existing.x = item.x;
        existing.z = item.z;
        existing.facing = item.facing;
      } else {
        remotePlayerEntries.set(item.id, {
          id: item.id,
          nickname: item.nickname,
          characterId: item.characterId,
          x: item.x,
          z: item.z,
          facing: item.facing,
          mesh: null
        });
      }
    }
    for (const [id, entry] of remotePlayerEntries.entries()) {
      if (!seen.has(id)) {
        if (entry.mesh && scene) scene.remove(entry.mesh);
        remotePlayerEntries.delete(id);
      }
    }
  });

  // 接收伺服器廣播的排行榜
  socket.on('rank', (payload) => {
    if (!payload) return;
    if (Array.isArray(payload.rankings)) {
      leaderboardRows = payload.rankings;
    } else if (Array.isArray(payload.leaderboard)) {
      leaderboardRows = payload.leaderboard;
    }
    if (mySocketId && Array.isArray(leaderboardRows)) {
      const mine = leaderboardRows.find(r => r.id === mySocketId);
      if (mine && (mine.completed || mine.completedAllSix)) {
        myFinishOrder = mine.finishOrder;
        roundElapsedSec = typeof mine.elapsedMs === 'number' ? (mine.elapsedMs / 1000).toFixed(1) : null;
      }
    }
  });

  socket.on('resetSuccess', (res) => {
    multiplayerNotice = res?.message || '已重置新一局';
  });

  socket.on('resetDenied', (res) => {
    multiplayerNotice = res?.message || '重置密碼錯誤';
  });

  socket.on('gameReset', () => {
    applyRoundResetFromServer();
    multiplayerNotice = '老師已開新一局！';
  });
}

// --------------------------------------------------------
// p5.js 主程式入口
// --------------------------------------------------------
function setup() {
  const cnv = createCanvas(windowWidth, windowHeight);
  cnv.style('position', 'fixed');
  cnv.style('inset', '0');
  cnv.style('z-index', '1');
  cnv.style('pointer-events', 'none');

  updateModeBtnPosition();
  buildCharacterCreatorUI();
  buildModalUI();

  if (window.THREE) {
    initWorld();
  } else {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
    script.onload = () => initWorld();
    document.head.appendChild(script);
  }
}

function draw() {
  if (!sceneReady) {
    background(232, 207, 212);
    fill(70);
    textAlign(CENTER, CENTER);
    textSize(18);
    text('正在載入 3D 櫻花溫泉古鎮...', width / 2, height / 2);
    return;
  }

  const dt = Math.min(deltaTime / 1000, 0.05);
  const t = millis() / 1000;

  if (!gameStarted) {
    updatePreviewWorld(dt, t);
    renderer.render(scene, camera);
    clear();
    return;
  }

  updateWorld(dt, t);
  renderer.render(scene, camera);
  drawHUD(t);
}

// --------------------------------------------------------
// 探索前角色建立畫面（HTML/CSS 疊加面板 + 3D即時預覽）
// --------------------------------------------------------
function buildCharacterCreatorUI() {
  creatorOverlay = document.createElement('div');
  Object.assign(creatorOverlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '10',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    padding: '20px 4vw',
    background: 'linear-gradient(90deg, rgba(25,20,38,0.65) 0%, rgba(25,20,38,0.18) 55%, rgba(25,20,38,0) 100%)',
    fontFamily: 'sans-serif',
    boxSizing: 'border-box'
  });

  const panel = document.createElement('div');
  Object.assign(panel.style, {
    width: '410px',
    maxWidth: '92vw',
    maxHeight: '94vh',
    overflowY: 'auto',
    background: 'rgba(255, 255, 255, 0.95)',
    backdropFilter: 'blur(10px)',
    borderRadius: '20px',
    padding: '22px 24px',
    boxShadow: '0 18px 42px rgba(0, 0, 0, 0.25)',
    color: '#2b2d42'
  });

  panel.innerHTML = `
    <div style="font-size: 20px; font-weight: 800; margin-bottom: 4px; color: #1d3557;">
      🌸 建立你的溫泉旅人
    </div>
    <div style="font-size: 12.5px; color: #6c757d; margin-bottom: 14px;">
      自訂名字、造型與隨行寵物，右側可即時預覽 3D 外觀
    </div>

    <div style="margin-bottom: 12px;">
      <label style="display:block; font-size:12.5px; font-weight:700; margin-bottom:5px;">旅人名字（最多12字）</label>
      <input id="char-name-input" type="text" maxlength="12" value="${playerConfig.name}" placeholder="請輸入名字（最多12字）"
        style="width:100%; padding:8px 12px; border:2px solid #dee2e6; border-radius:10px; font-size:14px; outline:none; box-sizing:border-box;" />
    </div>

    <div style="margin-bottom: 12px;">
      <div style="font-size:12.5px; font-weight:700; margin-bottom:5px;">頭髮造型</div>
      <div id="hair-style-group" style="display:grid; grid-template-columns:1fr 1fr; gap:7px;"></div>
    </div>

    <div style="margin-bottom: 12px;">
      <div style="font-size:12.5px; font-weight:700; margin-bottom:5px;">頭飾配件</div>
      <div id="accessory-group" style="display:grid; grid-template-columns:1fr 1fr; gap:7px;"></div>
    </div>

    <div style="margin-bottom: 12px;">
      <div style="font-size:12.5px; font-weight:700; margin-bottom:5px;">是否攜帶寵物</div>
      <div id="pet-group" style="display:grid; grid-template-columns:1fr 1fr; gap:7px;"></div>
    </div>

    <div style="margin-bottom: 12px;">
      <div style="font-size:12.5px; font-weight:700; margin-bottom:5px;">頭髮顏色</div>
      <div id="hair-color-group" style="display:flex; gap:10px; flex-wrap:wrap;"></div>
    </div>

    <div style="margin-bottom: 12px;">
      <div style="font-size:12.5px; font-weight:700; margin-bottom:5px;">和服顏色</div>
      <div id="kimono-color-group" style="display:flex; gap:10px; flex-wrap:wrap;"></div>
    </div>

    <div style="margin-bottom: 18px;">
      <div style="font-size:12.5px; font-weight:700; margin-bottom:5px;">腰帶顏色</div>
      <div id="obi-color-group" style="display:flex; gap:10px; flex-wrap:wrap;"></div>
    </div>

    <div style="display:flex; gap:10px;">
      <button id="random-char-btn" type="button"
        style="flex:1; padding:11px; border:none; border-radius:12px; background:#edf2f4; color:#2b2d42; font-size:13.5px; font-weight:700; cursor:pointer;">
        🎲 隨機搭配
      </button>
      <button id="start-explore-btn" type="button"
        style="flex:2; padding:11px; border:none; border-radius:12px; background:#e63946; color:#fff; font-size:15px; font-weight:800; cursor:pointer; box-shadow:0 6px 16px rgba(230,57,70,0.35);">
        出發探索小鎮 ➔
      </button>
    </div>
  `;

  creatorOverlay.appendChild(panel);
  document.body.appendChild(creatorOverlay);

  creatorNameInput = panel.querySelector('#char-name-input');
  creatorNameInput.addEventListener('input', () => {
    const val = Array.from(creatorNameInput.value.trim()).slice(0, 12).join('');
    playerConfig.name = val || '旅人小櫻';
  });

  renderCreatorOptions();

  panel.querySelector('#random-char-btn').addEventListener('click', () => {
    playerConfig.hairStyle = HAIR_STYLES[Math.floor(Math.random() * HAIR_STYLES.length)].id;
    playerConfig.accessory = HEAD_ACCESSORIES[Math.floor(Math.random() * HEAD_ACCESSORIES.length)].id;
    playerConfig.pet = PET_OPTIONS[Math.floor(Math.random() * PET_OPTIONS.length)].id;
    playerConfig.hairColorIdx = Math.floor(Math.random() * HAIR_COLORS.length);
    playerConfig.kimonoColorIdx = Math.floor(Math.random() * KIMONO_COLORS.length);
    playerConfig.obiColorIdx = Math.floor(Math.random() * OBI_COLORS.length);
    playerConfig.specialOutfitId = null;
    renderCreatorOptions();
    rebuildPlayerMesh();
  });

  panel.querySelector('#start-explore-btn').addEventListener('click', () => {
    const val = Array.from(creatorNameInput.value.trim()).slice(0, 12).join('');
    playerConfig.name = val || '旅人小櫻';
    gameStarted = true;
    creatorOverlay.style.display = 'none';
    if (player) {
      player.rotation.y = Math.PI;
    }
    emitPlayerJoin();
    emitPlayerMoveIfNeeded(true);
    emitProgressUpdate();
  });
}

function openCharacterCreator() {
  if (!creatorOverlay) return;
  closeModal();
  gameStarted = false;
  targetPos = null;
  if (creatorNameInput) creatorNameInput.value = playerConfig.name;
  renderCreatorOptions();
  creatorOverlay.style.display = 'flex';
}

function renderCreatorOptions() {
  if (!creatorOverlay) return;

  function renderOptionButtons(containerId, items, currentId, onSelect) {
    const group = creatorOverlay.querySelector(containerId);
    group.innerHTML = '';
    items.forEach(item => {
      const active = currentId === item.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = item.label;
      Object.assign(btn.style, {
        padding: '7px 9px',
        borderRadius: '10px',
        border: active ? '2px solid #e63946' : '1.5px solid #dee2e6',
        background: active ? '#fff0f3' : '#f8f9fa',
        color: active ? '#d90429' : '#2b2d42',
        fontWeight: active ? '700' : '500',
        fontSize: '12.5px',
        cursor: 'pointer'
      });
      btn.onclick = () => {
        onSelect(item.id);
        renderCreatorOptions();
        rebuildPlayerMesh();
      };
      group.appendChild(btn);
    });
  }

  renderOptionButtons('#hair-style-group', HAIR_STYLES, playerConfig.hairStyle, id => {
    playerConfig.hairStyle = id;
  });
  renderOptionButtons('#accessory-group', HEAD_ACCESSORIES, playerConfig.accessory, id => {
    playerConfig.accessory = id;
  });
  renderOptionButtons('#pet-group', PET_OPTIONS, playerConfig.pet, id => {
    playerConfig.pet = id;
  });

  function renderSwatches(containerId, list, currentIdx, onSelect) {
    const box = creatorOverlay.querySelector(containerId);
    box.innerHTML = '';
    list.forEach((item, idx) => {
      const active = currentIdx === idx;
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.title = item.name;
      Object.assign(swatch.style, {
        width: '32px',
        height: '32px',
        borderRadius: '50%',
        background: item.css,
        border: active ? '3px solid #1d3557' : '2px solid #ced4da',
        boxShadow: active ? '0 0 0 2px #fff inset, 0 3px 8px rgba(0,0,0,0.2)' : 'none',
        cursor: 'pointer',
        transform: active ? 'scale(1.12)' : 'scale(1)'
      });
      swatch.onclick = () => {
        onSelect(idx);
        renderCreatorOptions();
        rebuildPlayerMesh();
      };
      box.appendChild(swatch);
    });
  }

  renderSwatches('#hair-color-group', HAIR_COLORS, playerConfig.hairColorIdx, idx => {
    playerConfig.hairColorIdx = idx;
  });
  renderSwatches('#kimono-color-group', KIMONO_COLORS, playerConfig.specialOutfitId ? -1 : playerConfig.kimonoColorIdx, idx => {
    playerConfig.specialOutfitId = null;
    playerConfig.kimonoColorIdx = idx;
  });
  renderSwatches('#obi-color-group', OBI_COLORS, playerConfig.specialOutfitId ? -1 : playerConfig.obiColorIdx, idx => {
    playerConfig.specialOutfitId = null;
    playerConfig.obiColorIdx = idx;
  });
}

// --------------------------------------------------------
// 選擇題挑戰 & 溫泉商店 彈出視窗系統
// --------------------------------------------------------
function buildModalUI() {
  modalOverlay = document.createElement('div');
  Object.assign(modalOverlay.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '12',
    display: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px',
    background: 'rgba(16, 21, 43, 0.58)',
    backdropFilter: 'blur(4px)',
    fontFamily: 'sans-serif',
    boxSizing: 'border-box'
  });

  modalOverlay.addEventListener('click', e => {
    if (e.target === modalOverlay) closeModal();
  });

  modalBody = document.createElement('div');
  Object.assign(modalBody.style, {
    width: '490px',
    maxWidth: '94vw',
    maxHeight: '88vh',
    overflowY: 'auto',
    background: '#ffffff',
    borderRadius: '20px',
    padding: '24px 26px',
    boxShadow: '0 20px 50px rgba(0, 0, 0, 0.32)',
    color: '#2b2d42'
  });

  modalOverlay.appendChild(modalBody);
  document.body.appendChild(modalOverlay);
}

function closeModal() {
  currentModalMode = null;
  quizFeedback = '';
  if (modalOverlay) modalOverlay.style.display = 'none';
}

function openQuizModal() {
  const island = getCurrentPlatform();
  if (!island || !island.quiz) return;
  currentModalMode = 'quiz';
  quizFeedback = '';
  quizFeedbackOk = false;
  targetPos = null;
  renderQuizContent(island);
  modalOverlay.style.display = 'flex';
}

function renderQuizContent(island) {
  const q = island.quiz;
  modalBody.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
      <div style="font-size:18px; font-weight:800; color:#1d3557;">
        📝 ${island.no} ${island.name}・島嶼選擇題
      </div>
      <button id="modal-close-btn" type="button"
        style="border:none; background:#edf2f4; color:#2b2d42; width:30px; height:30px; border-radius:50%; font-weight:700; cursor:pointer;">✕</button>
    </div>

    <div style="display:inline-block; background:#fff3b0; color:#9c6644; font-size:12.5px; font-weight:700; padding:4px 10px; border-radius:999px; margin-bottom:14px;">
      ${q.solved ? '✓ 本島獎勵已領取（可重複練習）' : `🎁 答對獎勵：+${q.reward} 金幣`} ｜ 目前持有：🪙 ${playerCoins}
    </div>

    <div style="font-size:15.5px; font-weight:700; line-height:1.55; margin-bottom:16px; color:#1d3557;">
      ${q.question}
    </div>

    <div id="quiz-options-box" style="display:flex; flex-direction:column; gap:10px; margin-bottom:14px;"></div>

    <div id="quiz-feedback-box" style="min-height:24px; font-size:13.5px; font-weight:700; color:${quizFeedbackOk ? '#2a9d8f' : '#e63946'};">
      ${quizFeedback}
    </div>
  `;

  modalBody.querySelector('#modal-close-btn').onclick = closeModal;

  const optBox = modalBody.querySelector('#quiz-options-box');
  q.options.forEach((optText, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = optText;
    Object.assign(btn.style, {
      textAlign: 'left',
      padding: '12px 15px',
      borderRadius: '12px',
      border: '2px solid #dee2e6',
      background: '#f8f9fa',
      color: '#2b2d42',
      fontSize: '14px',
      fontWeight: '600',
      cursor: 'pointer'
    });
    btn.onmouseenter = () => {
      btn.style.borderColor = '#457b9d';
      btn.style.background = '#f1faee';
    };
    btn.onmouseleave = () => {
      btn.style.borderColor = '#dee2e6';
      btn.style.background = '#f8f9fa';
    };
    btn.onclick = () => {
      const hadAttemptedBefore = firstAttemptedIslandNos.has(island.no);
      firstAttemptedIslandNos.add(island.no);

      if (idx === q.answerIdx) {
        quizFeedbackOk = true;
        if (!q.solved) {
          q.solved = true;
          if (!hadAttemptedBefore) {
            q.firstTrySolved = true;
          }
          playerCoins += q.reward;
          quizFeedback = `🎉 答對了！獲得 ${q.reward} 金幣（目前共有 ${playerCoins} 金幣），快去商店兌換服裝與道具吧！`;
          emitProgressUpdate();
        } else {
          quizFeedback = '🎉 答對了！你已經非常熟悉這座小島的知識囉！';
        }
      } else {
        quizFeedbackOk = false;
        quizFeedback = '💡 答錯囉！提示就在本島的小知識卡片裡，再試一次看看吧！';
      }
      renderQuizContent(island);
    };
    optBox.appendChild(btn);
  });
}

function openShopModal() {
  currentModalMode = 'shop';
  targetPos = null;
  renderShopContent();
  modalOverlay.style.display = 'flex';
}

function renderShopContent() {
  modalBody.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
      <div style="font-size:19px; font-weight:800; color:#1d3557;">
        🏪 溫泉古鎮紀念商店
      </div>
      <button id="shop-close-btn" type="button"
        style="border:none; background:#edf2f4; color:#2b2d42; width:30px; height:30px; border-radius:50%; font-weight:700; cursor:pointer;">✕</button>
    </div>

    <div style="display:flex; justify-content:space-between; align-items:center; background:#fff8e7; border:1.5px solid #ffd166; padding:10px 14px; border-radius:12px; margin-bottom:16px;">
      <span style="font-size:13px; color:#6c584c;">到各小島回答選擇題即可賺取金幣！</span>
      <span style="font-size:15px; font-weight:800; color:#d97706;">🪙 ${playerCoins} 金幣</span>
    </div>

    <div style="font-size:13.5px; font-weight:800; color:#1d3557; margin-bottom:8px;">👘 限定特殊服裝</div>
    <div id="shop-outfits" style="display:flex; flex-direction:column; gap:9px; margin-bottom:16px;"></div>

    <div style="font-size:13.5px; font-weight:800; color:#1d3557; margin-bottom:8px;">🎒 隨身手持道具</div>
    <div id="shop-props" style="display:flex; flex-direction:column; gap:9px;"></div>
  `;

  modalBody.querySelector('#shop-close-btn').onclick = closeModal;

  const outfitsBox = modalBody.querySelector('#shop-outfits');
  const propsBox = modalBody.querySelector('#shop-props');

  SHOP_ITEMS.forEach(item => {
    const isOutfit = item.category === 'outfit';
    const isEquipped = isOutfit
      ? playerConfig.specialOutfitId === item.id
      : playerConfig.equippedProp === item.propType;

    const card = document.createElement('div');
    Object.assign(card.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '12px',
      padding: '11px 14px',
      borderRadius: '13px',
      border: isEquipped ? '2px solid #2a9d8f' : '1.5px solid #e9ecef',
      background: isEquipped ? '#f0fdf4' : '#f8f9fa'
    });

    const canAfford = playerCoins >= item.price;
    let btnLabel = `🪙 ${item.price} 兌換`;
    let btnBg = canAfford ? '#e63946' : '#adb5bd';
    let btnColor = '#fff';

    if (item.owned) {
      if (isEquipped) {
        btnLabel = '✓ 穿戴中（卸下）';
        btnBg = '#2a9d8f';
      } else {
        btnLabel = '穿戴裝備';
        btnBg = '#1d3557';
      }
    }

    card.innerHTML = `
      <div>
        <div style="font-size:14px; font-weight:800; color:#2b2d42;">${item.name}</div>
        <div style="font-size:12px; color:#6c757d; margin-top:2px;">${item.desc}</div>
      </div>
      <button type="button"
        style="flex-shrink:0; padding:8px 13px; border:none; border-radius:10px; background:${btnBg}; color:${btnColor}; font-size:12.5px; font-weight:700; cursor:${item.owned || canAfford ? 'pointer' : 'not-allowed'};">
        ${btnLabel}
      </button>
    `;

    const actionBtn = card.querySelector('button');
    actionBtn.onclick = () => {
      if (!item.owned) {
        if (playerCoins < item.price) return;
        playerCoins -= item.price;
        item.owned = true;
      }

      if (isOutfit) {
        playerConfig.specialOutfitId = isEquipped ? null : item.id;
      } else {
        playerConfig.equippedProp = isEquipped ? null : item.propType;
      }

      rebuildPlayerMesh();
      renderShopContent();
    };

    (isOutfit ? outfitsBox : propsBox).appendChild(card);
  });
}

// --------------------------------------------------------
// 初始化 Three.js 3D 場景
// --------------------------------------------------------
function initWorld() {
  raycaster = new THREE.Raycaster();
  mouseNDC = new THREE.Vector2();
  groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(DAY_LIGHT.bg);
  scene.fog = new THREE.Fog(DAY_LIGHT.bg, 75, 165);

  const aspect = windowWidth / windowHeight;
  camera = new THREE.PerspectiveCamera(45, aspect, 0.5, 350);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(windowWidth, windowHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.position = 'fixed';
  renderer.domElement.style.inset = '0';
  renderer.domElement.style.zIndex = '0';
  document.body.appendChild(renderer.domElement);

  hemiLight = new THREE.HemisphereLight(
    DAY_LIGHT.hemiSky,
    DAY_LIGHT.hemiGround,
    DAY_LIGHT.hemiIntensity
  );
  scene.add(hemiLight);

  sun = new THREE.DirectionalLight(DAY_LIGHT.sunColor, DAY_LIGHT.sunIntensity);
  sun.position.set(25, 40, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const d = 46;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  scene.add(sun);
  scene.add(sun.target);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(340, 340),
    new THREE.MeshLambertMaterial({ color: C.water })
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = -1.2;
  water.receiveShadow = true;
  scene.add(water);

  // 建立六座浮島平台
  for (const pf of platforms) {
    const topTex = makeFloorTex(pf.top);
    const sideMat = new THREE.MeshLambertMaterial({ color: 0x5c677d });
    const topMat = new THREE.MeshLambertMaterial({ map: topTex });
    const mats = [sideMat, sideMat, topMat, sideMat, sideMat, sideMat];

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(pf.w, 1.3, pf.d), mats);
    mesh.position.set(pf.x, -0.65, pf.z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);

    walkRects.push({
      minX: pf.x - pf.w / 2 + 0.45,
      maxX: pf.x + pf.w / 2 - 0.45,
      minZ: pf.z - pf.d / 2 + 0.45,
      maxZ: pf.z + pf.d / 2 - 0.45
    });
  }

  // 連接木橋
  buildBridge(-8, 0.5, -14, 0.5);
  buildBridge(0.5, -7, 0.5, -14);
  buildBridge(8, -1, 14, -1);
  buildBridge(-1.5, 7, -1.5, 12);
  buildBridge(-21, 8, -21, 12);

  // --- 01 鳥居參道佈置 ---
  buildTorii(0, 1.2);
  buildLantern(-2.8, 3.2);
  buildLantern(2.8, 3.2);
  buildLantern(-2.8, -2.5);
  buildLantern(2.8, -2.5);
  buildSakuraTree(-5.8, -4.8, 1.0);
  buildSakuraTree(5.8, 4.5, 0.95);

  // --- 02 櫻花庭園佈置 ---
  buildSakuraTree(-24.5, -3.5, 1.25);
  buildSakuraTree(-25.5, 3.8, 1.05);
  buildSakuraTree(-17.5, -4.2, 0.95);
  buildSakuraTree(-18.0, 5.2, 1.15);
  buildLantern(-16.0, 2.5);
  buildLantern(-23.5, 0.5);

  // --- 03 百年湯屋佈置 ---
  buildOnsenHouse(1, -20.5);
  buildSakuraTree(-6.2, -16.5, 1.0);
  buildSakuraTree(7.2, -16.5, 1.05);
  buildLantern(-2.5, -15.5);
  buildLantern(4.5, -15.5);

  // --- 04 竹林茶屋佈置 ---
  buildBambooCluster(23.5, -6.5);
  buildBambooCluster(24.0, 3.5);
  buildBambooCluster(16.5, -6.8);
  buildTeaStall(19.5, -5.2);
  buildLantern(16.0, 1.5);

  // --- 05 燈籠祈願島佈置 ---
  buildWishPavilion(-2, 20.5);
  buildLantern(-5.2, 16.5);
  buildLantern(1.5, 16.5);
  buildSakuraTree(-6.2, 21.2, 0.95);

  // --- 06 楓葉足湯島佈置 ---
  buildFootBath(-21, 20.5);
  buildMapleTree(-25.2, 16.2, 1.1);
  buildMapleTree(-16.8, 16.5, 0.95);
  buildLantern(-17.2, 21.2);

  // 集章光圈
  for (const st of stamps) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1.1, 24),
      new THREE.MeshBasicMaterial({ color: C.torii, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(st.x, 0.03, st.z);
    scene.add(ring);
    st.mesh = ring;
  }

  // 建立玩家角色
  rebuildPlayerMesh(0, 5.2);

  // 六座小島各自配置在島上散步的路人 NPC
  addIslandWalker(
    { kimono: 0x457b9d, obi: 0xffffff, hair: 0x3d2c2e, hairStyle: 'ponytail', accessory: 'none' },
    [[-4.5, -1.5], [4.5, -1.5], [4.5, 4.5], [-4.5, 4.5]],
    1.85
  );
  addIslandWalker(
    { kimono: 0xf4a261, obi: 0x2a9d8f, hair: 0x2b2d42, hairStyle: 'twin', accessory: 'sakura' },
    [[-23, -1], [-18, -1], [-18, 4.2], [-23, 4.2]],
    1.6
  );
  addIslandWalker(
    { kimono: 0x2a9d8f, obi: 0xffd166, hair: 0x5c3a21, hairStyle: 'bun', accessory: 'none' },
    [[-4.5, -16], [5.5, -16], [5.5, -17.5], [-4.5, -17.5]],
    1.5
  );
  addIslandWalker(
    { kimono: 0x8338ec, obi: 0xf8f9fa, hair: 0x1d1e22, hairStyle: 'bob', accessory: 'hat' },
    [[17.5, -1.5], [22.5, -1.5], [22.5, 2.5], [17.5, 2.5]],
    1.65
  );
  addIslandWalker(
    { kimono: 0xff8fa3, obi: 0x2b2d42, hair: 0x5c3a21, hairStyle: 'twin', accessory: 'fox' },
    [[-5.5, 14.5], [2.5, 14.5], [2.5, 17.5], [-5.5, 17.5]],
    1.55
  );
  addIslandWalker(
    { kimono: 0x3d5a80, obi: 0xe63946, hair: 0x1d1e22, hairStyle: 'ponytail', accessory: 'none' },
    [[-24.5, 14.5], [-17.5, 14.5], [-17.5, 17.5], [-24.5, 17.5]],
    1.5
  );

  // 飄落櫻花瓣
  const petalGeo = new THREE.CircleGeometry(0.11, 5);
  const petalMat = new THREE.MeshBasicMaterial({ color: 0xffb7c5, side: THREE.DoubleSide });
  for (let i = 0; i < 180; i++) {
    const pMesh = new THREE.Mesh(petalGeo, petalMat);
    pMesh.position.set(
      (Math.random() - 0.5) * 75,
      Math.random() * 20,
      (Math.random() - 0.5) * 75
    );
    pMesh.userData = {
      vy: 1.1 + Math.random() * 1.1,
      drift: Math.random() * Math.PI * 2
    };
    scene.add(pMesh);
    sakuraPetals.push(pMesh);
  }

  // 夜晚星空
  const starGeo = new THREE.OctahedronGeometry(0.16, 0);
  for (let i = 0; i < 90; i++) {
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0 });
    const star = new THREE.Mesh(starGeo, starMat);
    star.position.set(
      (Math.random() - 0.5) * 90,
      14 + Math.random() * 16,
      (Math.random() - 0.5) * 90
    );
    star.visible = false;
    star.userData = { phase: Math.random() * Math.PI * 2 };
    scene.add(star);
    nightStars.push(star);
  }

  sceneReady = true;
}

function addIslandWalker(appearance, path, speed) {
  const npc = makeChibi(appearance);
  npc.position.set(path[0][0], 0, path[0][1]);
  walkers.push({
    chibi: npc,
    path,
    idx: 0,
    speed
  });
}

// 依目前 playerConfig 重建玩家 3D 模型、特殊服裝、手持道具與隨行寵物
function rebuildPlayerMesh(initX = 0, initZ = 5.2) {
  let prevX = initX;
  let prevZ = initZ;
  let prevRotY = 0;

  if (player) {
    prevX = player.position.x;
    prevZ = player.position.z;
    prevRotY = player.rotation.y;
    scene.remove(player);
  }

  if (playerPet) {
    scene.remove(playerPet);
    playerPet = null;
  }

  let kimonoHex = KIMONO_COLORS[playerConfig.kimonoColorIdx].hex;
  let obiHex = OBI_COLORS[playerConfig.obiColorIdx].hex;

  if (playerConfig.specialOutfitId) {
    const outfit = SHOP_ITEMS.find(i => i.id === playerConfig.specialOutfitId);
    if (outfit) {
      kimonoHex = outfit.kimonoHex;
      obiHex = outfit.obiHex;
    }
  }

  player = makeChibi({
    kimono: kimonoHex,
    obi: obiHex,
    hair: HAIR_COLORS[playerConfig.hairColorIdx].hex,
    hairStyle: playerConfig.hairStyle,
    accessory: playerConfig.accessory,
    prop: playerConfig.equippedProp
  });
  player.position.set(prevX, 0, prevZ);
  player.rotation.y = prevRotY;

  playerLight = new THREE.PointLight(0xffd166, isNight ? 1.8 : 0, 9);
  playerLight.position.set(0, 2.2, 0);
  player.add(playerLight);

  if (playerConfig.pet && playerConfig.pet !== 'none') {
    playerPet = makePet(playerConfig.pet);
    playerPet.position.set(prevX + 0.85, 0, prevZ + 0.55);
    playerPet.rotation.y = prevRotY;
  }

  if (gameStarted) {
    emitPlayerJoin();
    emitPlayerMoveIfNeeded(true);
  }
}

function updatePreviewWorld(dt, t) {
  if (!player) return;
  player.rotation.y = Math.sin(t * 1.1) * 0.85;
  animateWalk(player, 0, dt);

  if (playerPet) {
    playerPet.position.set(player.position.x + 0.9, 0, player.position.z + 0.45);
    playerPet.rotation.y = Math.sin(t * 1.1 - 0.3) * 0.85;
    animatePet(playerPet, 0.35, dt, t);
  }

  for (const pt of sakuraPetals) {
    pt.position.y -= pt.userData.vy * dt;
    pt.position.x += Math.sin(t * 1.8 + pt.userData.drift) * 0.6 * dt;
    pt.rotation.x += dt * 2;
    pt.rotation.y += dt * 1.5;
    if (pt.position.y < -0.5) pt.position.y = 18;
  }

  camera.position.set(player.position.x - 1.35, 2.25, player.position.z + 4.4);
  camera.lookAt(player.position.x - 1.05, 1.1, player.position.z);

  sun.position.set(player.position.x + 25, 40, player.position.z + 20);
  sun.target.position.copy(player.position);
}

// --------------------------------------------------------
// 查詢玩家目前所在的浮島 & 小知識輪播控制
// --------------------------------------------------------
function getCurrentPlatform() {
  const px = player.position.x;
  const pz = player.position.z;
  for (const pf of platforms) {
    if (
      px >= pf.x - pf.w / 2 - 0.3 &&
      px <= pf.x + pf.w / 2 + 0.3 &&
      pz >= pf.z - pf.d / 2 - 0.3 &&
      pz <= pf.z + pf.d / 2 + 0.3
    ) {
      return pf;
    }
  }
  return null;
}

function nextTrivia() {
  const currentIsland = getCurrentPlatform();
  if (!currentIsland || !currentIsland.trivias) return;
  triviaIndex = (triviaIndex + 1) % currentIsland.trivias.length;
  triviaTimer = 0;
}

// --------------------------------------------------------
// 透視攝影機
// --------------------------------------------------------
function updatePitchFromMouse() {
  if (height <= 1 || isLeftDragging) return;
  const t = constrain(mouseY / height, 0, 1);
  const targetPitch = lerp(MAX_PITCH, MIN_PITCH, t);
  pitchDeg = lerp(pitchDeg, targetPitch, 0.18);
}

function updatePerspectiveCamera() {
  const pitchRad = radians(pitchDeg);
  const yawRad = radians(yawDeg);

  const horizDist = camDistance * cos(pitchRad);
  const vertDist = camDistance * sin(pitchRad);

  const offsetX = sin(yawRad) * horizDist;
  const offsetZ = cos(yawRad) * horizDist;

  camera.position.set(
    player.position.x + offsetX,
    player.position.y + vertDist,
    player.position.z + offsetZ
  );
  camera.lookAt(player.position.x, player.position.y + 0.8, player.position.z);
}

function getCameraBasisXZ() {
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) {
    forward.set(-1, 0, -1);
  }
  forward.normalize();

  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  return { forward, right };
}

// --------------------------------------------------------
// 切換白天 / 夜晚模式
// --------------------------------------------------------
function toggleDayNight() {
  if (!sceneReady) return;
  isNight = !isNight;

  if (isNight) {
    scene.background.setHex(NIGHT_LIGHT.bg);
    scene.fog.color.setHex(NIGHT_LIGHT.bg);
    sun.intensity = NIGHT_LIGHT.sunIntensity;
    sun.color.setHex(NIGHT_LIGHT.sunColor);
    hemiLight.intensity = NIGHT_LIGHT.hemiIntensity;
    hemiLight.color.setHex(NIGHT_LIGHT.hemiSky);
    hemiLight.groundColor.setHex(NIGHT_LIGHT.hemiGround);
    playerLight.intensity = 1.8;

    lanternLights.forEach(l => {
      l.material.emissive.setHex(0xffb703);
      l.material.emissiveIntensity = 1.6;
    });
    houseWindows.forEach(w => {
      w.material.emissive.setHex(0xffbe0b);
      w.material.emissiveIntensity = 1.4;
    });
    nightStars.forEach(s => (s.visible = true));
  } else {
    scene.background.setHex(DAY_LIGHT.bg);
    scene.fog.color.setHex(DAY_LIGHT.bg);
    sun.intensity = DAY_LIGHT.sunIntensity;
    sun.color.setHex(DAY_LIGHT.sunColor);
    hemiLight.intensity = DAY_LIGHT.hemiIntensity;
    hemiLight.color.setHex(DAY_LIGHT.hemiSky);
    hemiLight.groundColor.setHex(DAY_LIGHT.hemiGround);
    playerLight.intensity = 0;

    lanternLights.forEach(l => {
      l.material.emissive.setHex(0xffb703);
      l.material.emissiveIntensity = 0.2;
    });
    houseWindows.forEach(w => {
      w.material.emissive.setHex(0xffbe0b);
      w.material.emissiveIntensity = 0.15;
    });
    nightStars.forEach(s => (s.visible = false));
  }
}

// --------------------------------------------------------
// 3D 模型建構小工具
// --------------------------------------------------------
function makeMat(color, emissive = 0x000000, emissiveIntensity = 0) {
  return new THREE.MeshLambertMaterial({
    color,
    flatShading: true,
    emissive,
    emissiveIntensity
  });
}

function addBox(w, h, d, color, x, y, z, parent = scene) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), makeMat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addCyl(rt, rb, h, color, x, y, z, seg = 8, parent = scene) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), makeMat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addBall(r, color, x, y, z, detail = 1, parent = scene) {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, detail), makeMat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function makeFloorTex(type) {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 128;
  const ctx = cv.getContext('2d');

  if (type === 'stone') {
    ctx.fillStyle = '#cfccc9';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#a39e99';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, 56, 56);
    ctx.strokeRect(68, 4, 56, 56);
    ctx.strokeRect(4, 68, 56, 56);
    ctx.strokeRect(68, 68, 56, 56);
  } else if (type === 'grass') {
    ctx.fillStyle = '#7ea85c';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#f2a7b8';
    for (let i = 0; i < 16; i++) {
      ctx.fillRect((i * 29) % 120, (i * 47) % 120, 5, 5);
    }
  } else {
    ctx.fillStyle = '#9c7858';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#6e4b30';
    ctx.lineWidth = 4;
    for (let y = 0; y < 128; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y); ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function buildTorii(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  addCyl(0.22, 0.26, 3.6, C.torii, -1.6, 1.8, 0, 10, g);
  addCyl(0.22, 0.26, 3.6, C.torii, 1.6, 1.8, 0, 10, g);
  addCyl(0.26, 0.26, 0.35, C.dark, -1.6, 0.17, 0, 10, g);
  addCyl(0.26, 0.26, 0.35, C.dark, 1.6, 0.17, 0, 10, g);
  addBox(4.4, 0.28, 0.45, C.torii, 0, 3.55, 0, g);
  addBox(4.7, 0.16, 0.55, C.dark, 0, 3.74, 0, g);
  addBox(3.8, 0.2, 0.3, C.torii, 0, 2.85, 0, g);
  addBox(0.24, 0.65, 0.24, C.torii, 0, 3.2, 0, g);
  scene.add(g);

  blockCircles.push({ x: x - 1.6, z, r: 0.4 });
  blockCircles.push({ x: x + 1.6, z, r: 0.4 });
}

function buildSakuraTree(x, z, scale = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);

  addCyl(0.24, 0.36, 1.8, C.wood, 0, 0.9, 0, 7, g);
  addBall(1.35, C.sakura[0], 0, 2.5, 0, 1, g);
  addBall(1.05, C.sakura[1], -0.85, 2.1, 0.4, 1, g);
  addBall(1.0, C.sakura[2], 0.85, 2.2, -0.35, 1, g);
  addBall(0.85, C.sakura[1], 0.1, 3.2, 0.25, 1, g);

  scene.add(g);
  blockCircles.push({ x, z, r: 0.8 * scale });
}

function buildMapleTree(x, z, scale = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);

  addCyl(0.24, 0.36, 1.8, C.wood, 0, 0.9, 0, 7, g);
  addBall(1.3, C.maple[0], 0, 2.5, 0, 1, g);
  addBall(1.0, C.maple[1], -0.8, 2.1, 0.35, 1, g);
  addBall(0.95, C.maple[2], 0.8, 2.2, -0.3, 1, g);

  scene.add(g);
  blockCircles.push({ x, z, r: 0.8 * scale });
}

function buildLantern(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  addBox(0.65, 0.2, 0.65, 0xadb5bd, 0, 0.1, 0, g);
  addCyl(0.14, 0.18, 1.1, 0xadb5bd, 0, 0.75, 0, 6, g);
  const core = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.38, 0.36),
    makeMat(0xfff3b0, 0xffb703, 0.2)
  );
  core.position.y = 1.48;
  g.add(core);
  lanternLights.push(core);

  addCyl(0.05, 0.55, 0.35, 0x6c757d, 0, 1.84, 0, 6, g);
  scene.add(g);
  blockCircles.push({ x, z, r: 0.45 });
}

function buildOnsenHouse(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  addBox(6.4, 2.4, 3.6, 0xe8dad8, 0, 1.2, 0, g);
  for (const px of [-3.0, -1.0, 1.0, 3.0]) {
    addBox(0.22, 2.4, 3.7, C.wood, px, 1.2, 0, g);
  }
  for (const wx of [-2.0, 2.0]) {
    const win = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.75, 0.12),
      makeMat(0xffe699, 0xffbe0b, 0.15)
    );
    win.position.set(wx, 1.35, 1.82);
    g.add(win);
    houseWindows.push(win);
  }
  addCyl(1.4, 4.8, 1.3, C.dark, 0, 3.05, 0, 4, g).rotation.y = Math.PI / 4;
  addBox(1.4, 0.75, 0.12, 0x1d3557, 0, 1.45, 1.85, g);
  scene.add(g);
  blockRects.push({ minX: x - 3.4, maxX: x + 3.4, minZ: z - 2.0, maxZ: z + 2.0 });
}

function buildBambooCluster(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const offsets = [[-0.3, -0.2, 3.6], [0.3, 0.1, 4.2], [0, 0.35, 3.2], [-0.2, 0.3, 3.9]];
  for (const [ox, oz, h] of offsets) {
    addCyl(0.1, 0.11, h, 0x52b788, ox, h / 2, oz, 6, g);
    addBall(0.45, 0x74c69d, ox, h, oz, 0, g);
  }
  scene.add(g);
  blockCircles.push({ x, z, r: 0.75 });
}

function buildTeaStall(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  addBox(2.8, 0.85, 1.4, C.woodLight, 0, 0.42, 0, g);
  for (const sx of [-1.25, 1.25]) {
    addCyl(0.08, 0.08, 2.3, C.wood, sx, 1.15, -0.55, 6, g);
    addCyl(0.08, 0.08, 2.3, C.wood, sx, 1.15, 0.55, 6, g);
  }
  addBox(3.3, 0.25, 2.0, C.torii, 0, 2.35, 0, g);
  scene.add(g);
  blockRects.push({ minX: x - 1.6, maxX: x + 1.6, minZ: z - 0.9, maxZ: z + 0.9 });
}

function buildWishPavilion(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  addBox(3.6, 0.25, 2.6, C.woodLight, 0, 0.12, 0, g);
  for (const px of [-1.5, 1.5]) {
    for (const pz of [-1.0, 1.0]) {
      addCyl(0.1, 0.1, 2.4, C.wood, px, 1.2, pz, 6, g);
    }
  }
  addCyl(0.6, 3.2, 1.1, C.torii, 0, 2.85, 0, 4, g).rotation.y = Math.PI / 4;
  const hanging = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 10, 8),
    makeMat(0xfff3b0, 0xffb703, 0.35)
  );
  hanging.scale.set(0.9, 1.25, 0.9);
  hanging.position.set(0, 1.95, 0);
  g.add(hanging);
  lanternLights.push(hanging);

  scene.add(g);
  blockRects.push({ minX: x - 1.9, maxX: x + 1.9, minZ: z - 1.4, maxZ: z + 1.4 });
}

function buildFootBath(x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  addBox(4.2, 0.65, 2.4, C.wood, 0, 0.32, 0, g);
  const poolWater = new THREE.Mesh(
    new THREE.BoxGeometry(3.6, 0.1, 1.8),
    new THREE.MeshLambertMaterial({ color: 0x64dfdf })
  );
  poolWater.position.set(0, 0.62, 0);
  g.add(poolWater);

  scene.add(g);
  blockRects.push({ minX: x - 2.2, maxX: x + 2.2, minZ: z - 1.3, maxZ: z + 1.3 });
}

function buildBridge(x1, z1, x2, z2) {
  const cx = (x1 + x2) / 2;
  const cz = (z1 + z2) / 2;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);

  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  g.rotation.y = Math.atan2(dx, dz);

  addBox(2.6, 0.24, len, C.woodLight, 0, -0.05, 0, g);
  for (const sx of [-1.15, 1.15]) {
    addBox(0.14, 0.14, len, C.torii, sx, 0.68, 0, g);
    for (let z = -len / 2 + 0.4; z <= len / 2 - 0.4; z += 1.4) {
      addBox(0.16, 0.78, 0.16, C.wood, sx, 0.34, z, g);
    }
  }
  scene.add(g);

  if (Math.abs(dx) > Math.abs(dz)) {
    walkRects.push({ minX: Math.min(x1, x2) - 0.5, maxX: Math.max(x1, x2) + 0.5, minZ: cz - 1.1, maxZ: cz + 1.1 });
  } else {
    walkRects.push({ minX: cx - 1.1, maxX: cx + 1.1, minZ: Math.min(z1, z2) - 0.5, maxZ: Math.max(z1, z2) + 0.5 });
  }
}

// --------------------------------------------------------
// 大頭公仔角色、頭飾配件、手持道具與隨行寵物
// --------------------------------------------------------
function makeChibi({
  kimono = 0xe63946,
  obi = 0xffd166,
  hair = 0x1d1e22,
  hairStyle = 'bun',
  accessory = 'none',
  prop = null
}) {
  const root = new THREE.Group();

  // 和服與腰帶
  addCyl(0.24, 0.34, 0.72, kimono, 0, 0.65, 0, 10, root);
  addCyl(0.29, 0.3, 0.16, obi, 0, 0.72, 0, 10, root);

  // 頭部
  addBall(0.38, 0xffdcb8, 0, 1.35, 0, 2, root);

  // 基礎髮帽
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.4, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
    makeMat(hair)
  );
  hairCap.position.y = 1.38;
  hairCap.rotation.x = -0.25;
  root.add(hairCap);

  // 依髮型加入立體裝飾
  if (hairStyle === 'bun') {
    addBall(0.15, hair, 0, 1.76, -0.14, 1, root);
    addBox(0.28, 0.04, 0.04, obi, 0, 1.66, -0.14, root);
  } else if (hairStyle === 'twin') {
    addBall(0.14, hair, -0.38, 1.48, -0.08, 1, root);
    addBall(0.14, hair, 0.38, 1.48, -0.08, 1, root);
    addCyl(0.08, 0.13, 0.36, hair, -0.42, 1.26, -0.1, 7, root);
    addCyl(0.08, 0.13, 0.36, hair, 0.42, 1.26, -0.1, 7, root);
  } else if (hairStyle === 'ponytail') {
    const tail = addCyl(0.08, 0.14, 0.45, hair, 0, 1.35, -0.38, 8, root);
    tail.rotation.x = 0.45;
    addBall(0.09, obi, 0, 1.54, -0.3, 0, root);
  } else if (hairStyle === 'bob') {
    addBox(0.13, 0.34, 0.24, hair, -0.34, 1.24, 0.04, root);
    addBox(0.13, 0.34, 0.24, hair, 0.34, 1.24, 0.04, root);
    addBox(0.68, 0.34, 0.16, hair, 0, 1.24, -0.3, root);
  }

  // 頭飾配件
  if (accessory === 'sakura') {
    addBall(0.08, 0xff8fa3, 0.33, 1.56, 0.22, 0, root);
    addBall(0.045, 0xffd166, 0.35, 1.56, 0.27, 0, root);
  } else if (accessory === 'fox') {
    const maskGroup = new THREE.Group();
    maskGroup.position.set(0.24, 1.66, 0.22);
    maskGroup.rotation.set(-0.35, 0.35, -0.2);
    addBox(0.26, 0.24, 0.08, 0xffffff, 0, 0, 0, maskGroup);
    addCyl(0.01, 0.06, 0.12, 0xffffff, -0.08, 0.16, 0, 4, maskGroup);
    addCyl(0.01, 0.06, 0.12, 0xffffff, 0.08, 0.16, 0, 4, maskGroup);
    addBox(0.07, 0.04, 0.09, 0xd9381e, -0.06, 0.03, 0.01, maskGroup);
    addBox(0.07, 0.04, 0.09, 0xd9381e, 0.06, 0.03, 0.01, maskGroup);
    root.add(maskGroup);
  } else if (accessory === 'hat') {
    addCyl(0.06, 0.62, 0.26, 0xd4a373, 0, 1.78, 0, 14, root);
  }

  // 雙眼
  addBall(0.045, 0x1d1e22, -0.13, 1.35, 0.34, 0, root);
  addBall(0.045, 0x1d1e22, 0.13, 1.35, 0.34, 0, root);

  function makeLimb(x, y, r, len, color) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const limb = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), makeMat(color));
    limb.position.y = -len / 2;
    limb.castShadow = true;
    pivot.add(limb);
    root.add(pivot);
    return pivot;
  }

  const armL = makeLimb(-0.36, 0.92, 0.09, 0.36, kimono);
  const armR = makeLimb(0.36, 0.92, 0.09, 0.36, kimono);
  const legL = makeLimb(-0.14, 0.36, 0.09, 0.34, 0xffffff);
  const legR = makeLimb(0.14, 0.36, 0.09, 0.34, 0xffffff);

  // 若裝備商店兌換的「手持道具」，掛載於右手臂末端
  if (prop) {
    const propHolder = new THREE.Group();
    propHolder.position.set(0, -0.34, 0.12);
    if (prop === 'dango') {
      addCyl(0.012, 0.012, 0.42, 0xd4a373, 0, 0.14, 0, 6, propHolder);
      addBall(0.055, 0xff8fa3, 0, 0.28, 0, 0, propHolder);
      addBall(0.055, 0xffffff, 0, 0.18, 0, 0, propHolder);
      addBall(0.055, 0x52b788, 0, 0.08, 0, 0, propHolder);
    } else if (prop === 'lantern') {
      addCyl(0.012, 0.012, 0.32, 0x2b2d42, 0, 0.05, 0.12, 6, propHolder).rotation.x = Math.PI / 2;
      const glow = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 8, 6),
        makeMat(0xfff3b0, 0xffb703, 1.2)
      );
      glow.scale.set(0.9, 1.3, 0.9);
      glow.position.set(0, -0.14, 0.24);
      propHolder.add(glow);
    } else if (prop === 'matcha') {
      addCyl(0.12, 0.08, 0.14, 0x6b4423, 0, 0.04, 0.06, 10, propHolder);
      addCyl(0.105, 0.105, 0.02, 0x52b788, 0, 0.1, 0.06, 10, propHolder);
    } else if (prop === 'fan') {
      const fan = addCyl(0.24, 0.03, 0.02, 0xd9381e, 0, 0.1, 0.08, 8, propHolder);
      fan.rotation.x = Math.PI / 2;
      addBox(0.22, 0.04, 0.025, 0xffd166, 0, 0.14, 0.08, propHolder);
    }
    armR.add(propHolder);
  }

  root.userData = { armL, armR, legL, legR, phase: Math.random() * 6 };
  scene.add(root);
  return root;
}

// 建立 3D 隨行寵物（柴犬 / 三花貓 / 稻荷小狐）
function makePet(type) {
  const root = new THREE.Group();

  let bodyColor = 0xe09f3e;
  let bellyColor = 0xfff3b0;
  if (type === 'cat') {
    bodyColor = 0xf8f9fa;
    bellyColor = 0xf4a261;
  } else if (type === 'fox') {
    bodyColor = 0xe85d04;
    bellyColor = 0xffffff;
  }

  addBox(0.32, 0.26, 0.46, bodyColor, 0, 0.26, 0, root);
  addBox(0.28, 0.16, 0.22, bellyColor, 0, 0.24, 0.15, root);

  addBall(0.22, bodyColor, 0, 0.46, 0.24, 1, root);
  addBox(0.14, 0.11, 0.14, bellyColor, 0, 0.41, 0.4, root);
  addBall(0.035, 0x1d1e22, 0, 0.44, 0.48, 0, root);

  addBall(0.03, 0x1d1e22, -0.09, 0.49, 0.41, 0, root);
  addBall(0.03, 0x1d1e22, 0.09, 0.49, 0.41, 0, root);

  addCyl(0.01, 0.07, 0.16, bodyColor, -0.11, 0.65, 0.22, 4, root);
  addCyl(0.01, 0.07, 0.16, bodyColor, 0.11, 0.65, 0.22, 4, root);

  if (type === 'cat') {
    addBall(0.09, 0x2b2d42, -0.1, 0.56, 0.2, 0, root);
    addBall(0.11, 0xf4a261, 0.08, 0.36, -0.05, 0, root);
  }

  const tail = addBall(type === 'fox' ? 0.14 : 0.1, bellyColor, 0, 0.38, -0.28, 1, root);

  addCyl(0.04, 0.04, 0.16, bellyColor, -0.1, 0.08, 0.14, 6, root);
  addCyl(0.04, 0.04, 0.16, bellyColor, 0.1, 0.08, 0.14, 6, root);
  addCyl(0.04, 0.04, 0.16, bellyColor, -0.1, 0.08, -0.14, 6, root);
  addCyl(0.04, 0.04, 0.16, bellyColor, 0.1, 0.08, -0.14, 6, root);

  root.userData = { tail, phase: 0 };
  scene.add(root);
  return root;
}

function animatePet(pet, speedAmount, dt, t) {
  if (!pet) return;
  const u = pet.userData;
  u.phase += dt * (6 + speedAmount * 10);
  pet.position.y = Math.abs(Math.sin(u.phase)) * (0.03 + speedAmount * 0.09);
  if (u.tail) {
    u.tail.position.x = Math.sin(t * 9) * 0.08;
  }
}

function animateWalk(ch, amount, dt) {
  const u = ch.userData;
  if (amount > 0.05) {
    u.phase += dt * 11 * amount;
    const sw = Math.sin(u.phase) * 0.7 * amount;
    u.legL.rotation.x = sw;
    u.legR.rotation.x = -sw;
    u.armL.rotation.x = -sw;
    u.armR.rotation.x = sw;
    ch.position.y = Math.abs(Math.cos(u.phase)) * 0.07;
  } else {
    u.legL.rotation.x *= 0.8;
    u.legR.rotation.x *= 0.8;
    u.armL.rotation.x *= 0.8;
    u.armR.rotation.x *= 0.8;
    ch.position.y *= 0.8;
  }
}

// --------------------------------------------------------
// 移動、碰撞與更新邏輯
// --------------------------------------------------------
function canStandAt(x, z) {
  const onGround = walkRects.some(r => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ);
  if (!onGround) return false;

  const pr = 0.35;
  for (const b of blockRects) {
    if (x + pr > b.minX && x - pr < b.maxX && z + pr > b.minZ && z - pr < b.maxZ) return false;
  }
  for (const c of blockCircles) {
    if (Math.hypot(x - c.x, z - c.z) < c.r + pr) return false;
  }
  return true;
}

function tryMove(ch, dx, dz) {
  const nx = ch.position.x + dx;
  const nz = ch.position.z + dz;
  if (canStandAt(nx, nz)) {
    ch.position.x = nx;
    ch.position.z = nz;
    return true;
  }
  if (canStandAt(nx, ch.position.z)) {
    ch.position.x = nx;
    return true;
  }
  if (canStandAt(ch.position.x, nz)) {
    ch.position.z = nz;
    return true;
  }
  return false;
}

function updateWorld(dt, t) {
  updatePitchFromMouse();
  updatePerspectiveCamera();

  // 若開啟選擇題或商店視窗時暫停角色鍵盤移動
  let kx = 0, ky = 0;
  if (!currentModalMode) {
    if (keyIsDown(LEFT_ARROW) || keyIsDown(65)) kx -= 1;
    if (keyIsDown(RIGHT_ARROW) || keyIsDown(68)) kx += 1;
    if (keyIsDown(UP_ARROW) || keyIsDown(87)) ky += 1;
    if (keyIsDown(DOWN_ARROW) || keyIsDown(83)) ky -= 1;
  }

  let mx = 0, mz = 0;
  const speed = 6.2;

  if (kx !== 0 || ky !== 0) {
    targetPos = null;
    const { forward, right } = getCameraBasisXZ();
    mx = right.x * kx + forward.x * ky;
    mz = right.z * kx + forward.z * ky;
    const len = Math.hypot(mx, mz);
    mx = (mx / len) * speed * dt;
    mz = (mz / len) * speed * dt;
  } else if (targetPos && !currentModalMode) {
    const dx = targetPos.x - player.position.x;
    const dz = targetPos.z - player.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.25) {
      targetPos = null;
    } else {
      mx = (dx / dist) * speed * dt;
      mz = (dz / dist) * speed * dt;
    }
  }

  if (mx !== 0 || mz !== 0) {
    if (!tryMove(player, mx, mz)) targetPos = null;
    player.rotation.y = Math.atan2(mx, mz);
    animateWalk(player, 1, dt);
  } else {
    animateWalk(player, 0, dt);
  }

  // 每 0.1 秒送出自己的 x、z、面向給伺服器
  emitPlayerMoveIfNeeded(false);

  // 同步其他線上玩家 3D 模型
  syncRemotePlayersScene(dt);

  // 隨行寵物跟隨邏輯
  if (playerPet) {
    const desiredX = player.position.x - Math.sin(player.rotation.y) * 0.9 + Math.cos(player.rotation.y) * 0.45;
    const desiredZ = player.position.z - Math.cos(player.rotation.y) * 0.9 - Math.sin(player.rotation.y) * 0.45;
    const pdx = desiredX - playerPet.position.x;
    const pdz = desiredZ - playerPet.position.z;
    const pDist = Math.hypot(pdx, pdz);

    if (pDist > 6.5) {
      playerPet.position.x = desiredX;
      playerPet.position.z = desiredZ;
      animatePet(playerPet, 0, dt, t);
    } else if (pDist > 0.18) {
      const step = Math.min(pDist, 5.8 * dt);
      playerPet.position.x += (pdx / pDist) * step;
      playerPet.position.z += (pdz / pDist) * step;
      playerPet.rotation.y = Math.atan2(pdx, pdz);
      animatePet(playerPet, 1, dt, t);
    } else {
      animatePet(playerPet, 0, dt, t);
    }
  }

  for (const w of walkers) {
    const [tx, tz] = w.path[w.idx];
    const dx = tx - w.chibi.position.x;
    const dz = tz - w.chibi.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.3) {
      w.idx = (w.idx + 1) % w.path.length;
    } else {
      const vx = (dx / dist) * w.speed * dt;
      const vz = (dz / dist) * w.speed * dt;
      w.chibi.position.x += vx;
      w.chibi.position.z += vz;
      w.chibi.rotation.y = Math.atan2(vx, vz);
      animateWalk(w.chibi, 0.75, dt);
    }
  }

  for (const st of stamps) {
    if (!st.collected && Math.hypot(player.position.x - st.x, player.position.z - st.z) < 1.35) {
      st.collected = true;
      st.mesh.material.color.setHex(0x2a9d8f);
    }
    st.mesh.scale.setScalar(1 + Math.sin(t * 4) * 0.08);
  }

  const currentIsland = getCurrentPlatform();
  if (currentIsland) {
    if (activeIslandNo !== currentIsland.no) {
      activeIslandNo = currentIsland.no;
      triviaIndex = 0;
      triviaTimer = 0;
    } else if (!currentModalMode) {
      triviaTimer += dt;
      if (triviaTimer >= TRIVIA_INTERVAL) {
        triviaTimer = 0;
        triviaIndex = (triviaIndex + 1) % currentIsland.trivias.length;
      }
    }
  } else {
    activeIslandNo = null;
    triviaTimer = 0;
  }

  for (const pt of sakuraPetals) {
    pt.position.y -= pt.userData.vy * dt;
    pt.position.x += Math.sin(t * 1.8 + pt.userData.drift) * 0.6 * dt;
    pt.rotation.x += dt * 2;
    pt.rotation.y += dt * 1.5;
    if (pt.position.y < -0.5) pt.position.y = 18;
  }

  if (isNight) {
    for (const st of nightStars) {
      st.position.x = player.position.x + (((st.position.x - player.position.x + 45) % 90 + 90) % 90 - 45);
      st.position.z = player.position.z + (((st.position.z - player.position.z + 45) % 90 + 90) % 90 - 45);
      const pulse = 0.75 + Math.sin(t * 3 + st.userData.phase) * 0.35;
      st.scale.setScalar(pulse);
    }
  }

  updatePerspectiveCamera();

  sun.position.set(player.position.x + 25, 40, player.position.z + 20);
  sun.target.position.copy(player.position);
}

// --------------------------------------------------------
// 2D 介面與標籤（HUD）
// --------------------------------------------------------
function updateModeBtnPosition() {
  shopBtn.x = width - 224;
  shopBtn.y = 204;
  modeBtn.x = width - 224;
  modeBtn.y = 235;
  editCharBtn.x = width - 224;
  editCharBtn.y = 266;
  resetKeyBtn.x = width - 224;
  resetKeyBtn.y = 295;
  resetSendBtn.x = width - 128;
  resetSendBtn.y = 295;
}

function worldToScreen(x, y, z) {
  const v = new THREE.Vector3(x, y, z).project(camera);
  return {
    x: ((v.x + 1) / 2) * width,
    y: ((1 - v.y) / 2) * height
  };
}

function drawHUD(t) {
  clear();
  textFont('sans-serif');

  // 六座浮島標籤
  for (const pf of platforms) {
    const pos = worldToScreen(pf.x, 3.8, pf.z);
    const st = stamps.find(s => s.no === pf.no);
    const done = st && st.collected;

    noStroke();
    fill(done ? 'rgba(42, 157, 143, 0.92)' : 'rgba(255, 255, 255, 0.9)');
    rectMode(CENTER);
    rect(pos.x, pos.y, 126, 30, 15);

    fill(done ? 255 : 40);
    textAlign(CENTER, CENTER);
    textSize(12.5);
    textStyle(BOLD);
    const quizTag = pf.quiz && pf.quiz.solved ? '★' : '?';
    text(`${done ? '✓' : pf.no} ${pf.name} [${quizTag}]`, pos.x, pos.y + 1);
  }

  // 其他線上玩家頭頂名牌
  for (const entry of remotePlayerEntries.values()) {
    if (!entry.mesh) continue;
    const rPos = worldToScreen(entry.mesh.position.x, entry.mesh.position.y + 2.25, entry.mesh.position.z);
    textSize(11.5);
    textStyle(BOLD);
    const rLabel = entry.nickname || '旅人';
    const rW = max(64, textWidth(rLabel) + 20);
    fill('rgba(43, 45, 66, 0.85)');
    rectMode(CENTER);
    rect(rPos.x, rPos.y, rW, 22, 11);
    fill('#90e0ef');
    textAlign(CENTER, CENTER);
    text(rLabel, rPos.x, rPos.y + 0.5);
  }

  // 玩家角色頭頂名牌
  if (player) {
    const pPos = worldToScreen(player.position.x, player.position.y + 2.25, player.position.z);
    textSize(12);
    textStyle(BOLD);
    const tagW = max(72, textWidth(playerConfig.name) + 22);
    fill('rgba(29, 53, 87, 0.88)');
    rectMode(CENTER);
    rect(pPos.x, pPos.y, tagW, 24, 12);
    fill('#ffd166');
    textAlign(CENTER, CENTER);
    text(playerConfig.name, pPos.x, pPos.y + 0.5);
  }

  // 左上角操作說明與玩家名稱
  rectMode(CORNER);
  fill(isNight ? 'rgba(20, 27, 52, 0.86)' : 'rgba(255, 255, 255, 0.86)');
  rect(20, 20, 360, 188, 14);

  fill(isNight ? 255 : 35);
  textAlign(LEFT, TOP);
  textSize(16.5);
  textStyle(BOLD);
  text(
    isNight ? `🌙 ${playerConfig.name} 的溫泉古鎮（夜）` : `☀️ ${playerConfig.name} 的溫泉古鎮（晝）`,
    36,
    34
  );

  textSize(12.5);
  textStyle(NORMAL);
  fill(isNight ? 215 : 85);
  text('• 方向鍵 / WASD 或點擊地面移動', 36, 62);
  text(`• 滑鼠上下調俯角：${Math.round(pitchDeg)}°（90°～15°）`, 36, 81);
  text(`• 按住左鍵拖曳旋轉＋調俯角（方位 ${Math.round(yawDeg)}°）`, 36, 100);
  text('• 滾輪縮放視距 ｜ 按 N 鍵切換日夜', 36, 119);
  text('• 走進浮島按 Q 回答選擇題賺金幣（K 切換小知識）', 36, 138);
  text('• 按 B 鍵或點右上角「溫泉商店」兌換服裝與道具', 36, 157);

  const onlineCount = (socket && socket.connected ? 1 : 0) + remotePlayerEntries.size;
  const finishInfo = myFinishOrder ? `・第${myFinishOrder}名(${roundElapsedSec ?? '-'}s)` : '';
  fill(isNight ? '#90e0ef' : '#1d3557');
  text(`• 線上人數：${onlineCount} 人${finishInfo}${multiplayerNotice ? ' ｜ ' + multiplayerNotice : ''}`, 36, 176);

  // 右上角金幣、集章、商店、日夜切換、重新換裝與老師 Reset 卡
  const count = stamps.filter(s => s.collected).length;
  const solvedCount = platforms.filter(p => p.quiz && p.quiz.solved).length;
  fill(isNight ? 'rgba(20, 27, 52, 0.86)' : 'rgba(255, 255, 255, 0.86)');
  rect(width - 242, 20, 222, 312, 14);

  // 金幣餘額膠囊
  fill(isNight ? 'rgba(255, 209, 102, 0.2)' : '#fff8e7');
  rect(width - 224, 30, 186, 26, 9);
  fill(isNight ? '#ffd166' : '#d97706');
  textAlign(LEFT, CENTER);
  textSize(13);
  textStyle(BOLD);
  text(`🪙 金幣：${playerCoins}  |  答題：${solvedCount}/6`, width - 214, 43);

  fill(isNight ? 255 : 35);
  textAlign(LEFT, TOP);
  textSize(12.5);
  text(`集章 (${count}/${stamps.length})`, width - 224, 62);

  textSize(11.5);
  textStyle(NORMAL);
  stamps.forEach((s, idx) => {
    const y = 82 + idx * 19;
    const pf = platforms[idx];
    const qDone = pf && pf.quiz && pf.quiz.solved;
    fill(s.collected ? '#2a9d8f' : (isNight ? 185 : 110));
    text(`${s.collected ? '★' : '☆'} ${s.no} ${s.title}${qDone ? ' (已答)' : ''}`, width - 224, y);
  });

  // 1. 溫泉商店按鈕
  const hoverShop =
    mouseX >= shopBtn.x &&
    mouseX <= shopBtn.x + shopBtn.w &&
    mouseY >= shopBtn.y &&
    mouseY <= shopBtn.y + shopBtn.h;

  fill(hoverShop ? '#f77f00' : '#f4a261');
  rect(shopBtn.x, shopBtn.y, shopBtn.w, shopBtn.h, 8);
  fill(25);
  textAlign(CENTER, CENTER);
  textSize(12);
  textStyle(BOLD);
  text('🏪 溫泉商店（B）', shopBtn.x + shopBtn.w / 2, shopBtn.y + shopBtn.h / 2 + 0.5);

  // 2. 日夜切換按鈕
  const hoverMode =
    mouseX >= modeBtn.x &&
    mouseX <= modeBtn.x + modeBtn.w &&
    mouseY >= modeBtn.y &&
    mouseY <= modeBtn.y + modeBtn.h;

  fill(isNight ? (hoverMode ? '#ffd166' : '#e9c46a') : (hoverMode ? '#264653' : '#1d3557'));
  rect(modeBtn.x, modeBtn.y, modeBtn.w, modeBtn.h, 8);

  fill(isNight ? 25 : 255);
  textSize(11.5);
  text(
    isNight ? '☀️ 切換白天模式' : '🌙 切換夜晚模式',
    modeBtn.x + modeBtn.w / 2,
    modeBtn.y + modeBtn.h / 2 + 0.5
  );

  // 3. 重新換裝按鈕
  const hoverEdit =
    mouseX >= editCharBtn.x &&
    mouseX <= editCharBtn.x + editCharBtn.w &&
    mouseY >= editCharBtn.y &&
    mouseY <= editCharBtn.y + editCharBtn.h;

  fill(hoverEdit ? '#e63946' : (isNight ? '#3d405b' : '#edf2f4'));
  rect(editCharBtn.x, editCharBtn.y, editCharBtn.w, editCharBtn.h, 8);

  fill(hoverEdit ? 255 : (isNight ? 235 : 45));
  textSize(11.5);
  text('🎨 重新換裝造型', editCharBtn.x + editCharBtn.w / 2, editCharBtn.y + editCharBtn.h / 2 + 0.5);

  // 4. 老師密碼設定 & Reset 按鈕
  const hoverKey =
    mouseX >= resetKeyBtn.x &&
    mouseX <= resetKeyBtn.x + resetKeyBtn.w &&
    mouseY >= resetKeyBtn.y &&
    mouseY <= resetKeyBtn.y + resetKeyBtn.h;
  fill(hoverKey ? '#475569' : '#334155');
  rect(resetKeyBtn.x, resetKeyBtn.y, resetKeyBtn.w, resetKeyBtn.h, 7);
  fill(255);
  textSize(11);
  text(teacherResetKey ? `密碼(${teacherResetKey.length}碼)` : '設老師密碼', resetKeyBtn.x + resetKeyBtn.w / 2, resetKeyBtn.y + resetKeyBtn.h / 2 + 0.5);

  const hoverSendReset =
    mouseX >= resetSendBtn.x &&
    mouseX <= resetSendBtn.x + resetSendBtn.w &&
    mouseY >= resetSendBtn.y &&
    mouseY <= resetSendBtn.y + resetSendBtn.h;
  fill(hoverSendReset ? '#be123c' : '#e11d48');
  rect(resetSendBtn.x, resetSendBtn.y, resetSendBtn.w, resetSendBtn.h, 7);
  fill(255);
  text('送出 Reset', resetSendBtn.x + resetSendBtn.w / 2, resetSendBtn.y + resetSendBtn.h / 2 + 0.5);

  // 右下角：即時排行榜（來自伺服器 rank 事件）
  const rankW = 222;
  const rankH = 165;
  const rankX = width - rankW - 20;
  const rankY = height - rankH - 126;
  fill(isNight ? 'rgba(20, 27, 52, 0.88)' : 'rgba(255, 255, 255, 0.9)');
  rect(rankX, rankY, rankW, rankH, 14);

  fill('#d97706');
  textAlign(LEFT, TOP);
  textSize(12.5);
  textStyle(BOLD);
  text('🏆 即時排行榜', rankX + 14, rankY + 11);

  textSize(11);
  textStyle(NORMAL);
  const rows = leaderboardRows.slice(0, 5);
  if (rows.length === 0) {
    fill(isNight ? 200 : 100);
    text('等待伺服器排行榜資料...', rankX + 14, rankY + 34);
  } else {
    rows.forEach((r, idx) => {
      const y = rankY + 32 + idx * 24;
      const isMe = r.id === mySocketId;
      fill(isMe ? '#e63946' : (isNight ? 240 : 40));
      const done = r.completed || r.completedAllSix;
      const secStr = typeof r.elapsedMs === 'number' ? `${(r.elapsedMs / 1000).toFixed(1)}s` : '';
      const statusStr = done ? `#${r.finishOrder}全對 ${secStr}` : `${r.correctCount ?? 0}/6(首${r.firstTryCorrectCount ?? 0})`;
      text(`${idx + 1}.${r.nickname || '玩家'} ${statusStr}`, rankX + 14, y, rankW - 28);
    });
  }

  // 底部：走到任一小島時顯示該島專屬「小知識輪播 + 選擇題賺金幣按鈕」
  const currentIsland = getCurrentPlatform();
  if (currentIsland && currentIsland.trivias) {
    const total = currentIsland.trivias.length;
    const textContent = currentIsland.trivias[triviaIndex % total];

    const boxW = min(width - 40, 680);
    const boxH = 96;
    const bx = (width - boxW) / 2;
    const by = height - boxH - 22;

    fill(isNight ? 'rgba(20, 27, 52, 0.94)' : 'rgba(29, 53, 87, 0.94)');
    rect(bx, by, boxW, boxH, 16);

    fill('#ffd166');
    textAlign(LEFT, TOP);
    textSize(13.5);
    textStyle(BOLD);
    text(
      `💡 ${currentIsland.no} ${currentIsland.name}・小知識 (${(triviaIndex % total) + 1} / ${total})`,
      bx + 18,
      by + 12
    );

    // 選擇題按鈕（位於卡片右上角）
    quizTriggerBtn.w = 158;
    quizTriggerBtn.h = 26;
    quizTriggerBtn.x = bx + boxW - quizTriggerBtn.w - 16;
    quizTriggerBtn.y = by + 9;

    const hoverQuiz =
      mouseX >= quizTriggerBtn.x &&
      mouseX <= quizTriggerBtn.x + quizTriggerBtn.w &&
      mouseY >= quizTriggerBtn.y &&
      mouseY <= quizTriggerBtn.y + quizTriggerBtn.h;

    const qSolved = currentIsland.quiz && currentIsland.quiz.solved;
    fill(qSolved ? '#2a9d8f' : (hoverQuiz ? '#ffbe0b' : '#e63946'));
    rect(quizTriggerBtn.x, quizTriggerBtn.y, quizTriggerBtn.w, quizTriggerBtn.h, 8);

    fill(qSolved ? 255 : (hoverQuiz ? 25 : 255));
    textAlign(CENTER, CENTER);
    textSize(11.5);
    textStyle(BOLD);
    text(
      qSolved ? '✓ 已答題（再挑戰）' : '📝 答題賺 +50 金幣 (Q)',
      quizTriggerBtn.x + quizTriggerBtn.w / 2,
      quizTriggerBtn.y + quizTriggerBtn.h / 2 + 0.5
    );

    // 小知識內文
    fill(255);
    textAlign(LEFT, TOP);
    textSize(12.5);
    textStyle(NORMAL);
    text(textContent, bx + 18, by + 40, boxW - 36, boxH - 52);

    // 自動輪播進度條
    const progress = constrain(1 - triviaTimer / TRIVIA_INTERVAL, 0, 1);
    fill('rgba(255, 255, 255, 0.16)');
    rect(bx + 18, by + boxH - 8, boxW - 36, 3, 2);
    fill('#2ec4b6');
    rect(bx + 18, by + boxH - 8, (boxW - 36) * progress, 3, 2);
  }
}

// --------------------------------------------------------
// 互動與視窗事件
// --------------------------------------------------------
function mousePressed() {
  if (!sceneReady || !gameStarted || currentModalMode) return;

  // 1. 商店按鈕
  if (
    mouseButton === LEFT &&
    mouseX >= shopBtn.x &&
    mouseX <= shopBtn.x + shopBtn.w &&
    mouseY >= shopBtn.y &&
    mouseY <= shopBtn.y + shopBtn.h
  ) {
    openShopModal();
    return;
  }

  // 2. 日夜切換按鈕
  if (
    mouseButton === LEFT &&
    mouseX >= modeBtn.x &&
    mouseX <= modeBtn.x + modeBtn.w &&
    mouseY >= modeBtn.y &&
    mouseY <= modeBtn.y + modeBtn.h
  ) {
    toggleDayNight();
    return;
  }

  // 3. 重新換裝按鈕
  if (
    mouseButton === LEFT &&
    mouseX >= editCharBtn.x &&
    mouseX <= editCharBtn.x + editCharBtn.w &&
    mouseY >= editCharBtn.y &&
    mouseY <= editCharBtn.y + editCharBtn.h
  ) {
    openCharacterCreator();
    return;
  }

  // 4a. 老師密碼輸入按鈕
  if (
    mouseButton === LEFT &&
    mouseX >= resetKeyBtn.x &&
    mouseX <= resetKeyBtn.x + resetKeyBtn.w &&
    mouseY >= resetKeyBtn.y &&
    mouseY <= resetKeyBtn.y + resetKeyBtn.h
  ) {
    const pwd = window.prompt('請輸入老師重置密碼（TEACHER_KEY）：', teacherResetKey);
    if (pwd !== null) teacherResetKey = pwd;
    return;
  }

  // 4b. 送出 Reset 按鈕
  if (
    mouseButton === LEFT &&
    mouseX >= resetSendBtn.x &&
    mouseX <= resetSendBtn.x + resetSendBtn.w &&
    mouseY >= resetSendBtn.y &&
    mouseY <= resetSendBtn.y + resetSendBtn.h
  ) {
    if (socket && socket.connected) {
      socket.emit('reset', { key: teacherResetKey });
    } else {
      multiplayerNotice = '尚未連線至伺服器';
    }
    return;
  }

  // 5. 底部小島選擇題按鈕
  if (
    mouseButton === LEFT &&
    getCurrentPlatform() &&
    mouseX >= quizTriggerBtn.x &&
    mouseX <= quizTriggerBtn.x + quizTriggerBtn.w &&
    mouseY >= quizTriggerBtn.y &&
    mouseY <= quizTriggerBtn.y + quizTriggerBtn.h
  ) {
    openQuizModal();
    return;
  }

  if (mouseButton === LEFT) {
    isLeftDragging = true;
    dragMoved = false;
    lastDragX = mouseX;
    lastDragY = mouseY;
  }
}

function mouseDragged() {
  if (!sceneReady || !gameStarted || currentModalMode || !isLeftDragging || mouseButton !== LEFT) return;
  const dx = mouseX - lastDragX;
  const dy = mouseY - lastDragY;

  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
    dragMoved = true;
  }

  yawDeg = (yawDeg - dx * 0.35) % 360;
  if (yawDeg < 0) yawDeg += 360;

  pitchDeg = constrain(pitchDeg - dy * 0.25, MIN_PITCH, MAX_PITCH);

  lastDragX = mouseX;
  lastDragY = mouseY;
}

function mouseReleased() {
  if (!sceneReady || !gameStarted || currentModalMode || mouseButton !== LEFT) return;

  if (isLeftDragging && !dragMoved) {
    mouseNDC.x = (mouseX / width) * 2 - 1;
    mouseNDC.y = -(mouseY / height) * 2 + 1;
    raycaster.setFromCamera(mouseNDC, camera);
    const hit = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(groundPlane, hit)) {
      if (canStandAt(hit.x, hit.z)) targetPos = hit;
    }
  }

  isLeftDragging = false;
  dragMoved = false;
}

function mouseWheel(event) {
  if (!sceneReady || !gameStarted || currentModalMode) return;
  camDistance = constrain(camDistance + event.delta * 0.025, 18, 80);
}

function keyPressed() {
  if (!sceneReady || !gameStarted) return;

  if (keyCode === ESCAPE && currentModalMode) {
    closeModal();
    return;
  }
  if (currentModalMode) return;

  if (key === 'n' || key === 'N') {
    toggleDayNight();
  } else if (key === 'k' || key === 'K' || key === ' ') {
    nextTrivia();
  } else if (key === 'q' || key === 'Q') {
    openQuizModal();
  } else if (key === 'b' || key === 'B') {
    openShopModal();
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  updateModeBtnPosition();
  if (sceneReady && camera && renderer) {
    camera.aspect = windowWidth / windowHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(windowWidth, windowHeight);
  }
}