// UI strings, en + zh. The lobby toggle picks the language before joining;
// rooms are monolingual — the server locks the language on the first joiner
// and every client in the room renders the same language afterwards.

export type Lang = "en" | "zh";

/** One language pack: all UI strings for the game. */
export interface Strings {
  tagline: string;
  dealIn: string;
  sitDown: string;
  yourName: string;
  roomCode: string;
  enterCode: string;
  takeSeat: string;
  gameRunning: string;
  connecting: string;
  rejoin: (code: string, name: string) => string;
  language: string;
  howItWorks: string;
  waitingForPlayers: string;
  seated: (n: number) => string;
  seatedReady: (n: number) => string;
  startRound: string;
  startGame: string;
  roundNum: (n: number) => string;
  weAsk: string;
  yourRealAnswer: string;
  typeHonest: string;
  left: (n: number) => string;
  lockAnswer: string;
  waitingFor: (name: string) => string;
  lockedInComposing: string;
  composingCard: (name: string) => string;
  houseKnows: (parts: string) => string;
  factOn: (n: number, name: string) => string;
  factS: (n: number) => string;
  pickRealOne: (name: string) => string;
  tapAgain: string;
  answersLocked: string;
  waitingCall: (name: string) => string;
  deciding: (name: string) => string;
  verdict: (n: number) => string;
  stampCalled: string;
  stampPlayed: string;
  calledBluff: string;
  gotPlayed: string;
  pickedReal: string;
  pickedFake: string;
  takesPoint: string;
  realAnswer: string;
  theFake: string;
  callerPicked: string;
  nextRound: string;
  house: string;
  table: string;
  leave: string;
  stay: string;
  roundAborts: string;
  leaveRoom: string;
  connLost: string;
  reconnecting: string;
  lostRoom: string;
  copyHint: string;
  copied: string;
  youName: string;
  soundOn: string;
  soundOff: string;
  roles: Record<"asker" | "answerer" | "spectator", { label: string; hint: string }>;
  waitingLines: string[];
  tableWait: Record<"answerer" | "asker" | "locked" | "deciding" | "forging", string>;
}

export const STRINGS: Record<Lang, Strings> = {
  en: {
    tagline: "many answers. one is theirs. spot the real one.",
    dealIn: "deal me in",
    sitDown: "sit down",
    yourName: "your name",
    roomCode: "room code",
    enterCode: "enter the 4-letter code",
    takeSeat: "take a seat — deal me in",
    gameRunning: "a game is running — sit down",
    connecting: "connecting…",
    rejoin: (code: string, name: string) => `rejoin ${code} as ${name}`,
    language: "language",
    howItWorks:
      "how it works: we deal a question. one of you answers privately. we stack more answers in their voice — the caller has to spot the real one.",
    waitingForPlayers: "waiting for players",
    seated: (n: number) => `${n} seated — need 2 to start. share the code`,
    seatedReady: (n: number) => `${n} seated — ready to play. share the code`,
    startRound: "start round",
    startGame: "start game",
    roundNum: (n: number) => `round ${n}`,
    weAsk: "we ask",
    yourRealAnswer: "your real answer — nobody else sees it",
    typeHonest: "type your honest answer…",
    left: (n: number) => `${n} left`,
    lockAnswer: "lock answer",
    waitingFor: (name: string) => `waiting for ${name} to answer…`,
    lockedInComposing: "locked in. the house is composing…",
    composingCard: (name: string) => `the answers are coming — the house is composing ${name}'s card…`,
    houseKnows: (parts: string) => `the house knows ${parts}`,
    factOn: (n: number, name: string) => `${n} fact${n === 1 ? "" : "s"} on ${name}`,
    factS: (n: number) => `fact${n === 1 ? "" : "s"}`,
    pickRealOne: (name: string) => `one of these is ${name} — pick the real one`,
    tapAgain: "tap again to lock this pick",
    answersLocked: "answers locked…",
    waitingCall: (name: string) => `locked in — waiting for ${name} to call it…`,
    deciding: (name: string) => `the answers are in — ${name} is deciding…`,
    verdict: (n: number) => `round ${n} — the verdict`,
    stampCalled: "called",
    stampPlayed: "played",
    calledBluff: "called the bluff",
    gotPlayed: "got played",
    pickedReal: "picked the real answer —",
    pickedFake: "picked the fake —",
    takesPoint: "takes the point",
    realAnswer: "real answer",
    theFake: "the fake",
    callerPicked: "the caller picked this",
    nextRound: "next round",
    house: "house",
    table: "table",
    leave: "leave",
    stay: "stay",
    roundAborts: "round aborts for everyone — leave?",
    leaveRoom: "leave the room?",
    connLost: "connection lost — reconnecting…",
    reconnecting: "reconnecting…",
    lostRoom: "lost the room — your seat is kept for 30 min, tap rejoin.",
    copyHint: "click to copy room code",
    copied: "copied",
    youName: "you",
    soundOn: "sound on — click to mute",
    soundOff: "sound off — click to unmute",
    roles: {
      asker: { label: "the caller", hint: "call the bluff" },
      answerer: { label: "the hand", hint: "play it straight" },
      spectator: { label: "the rail", hint: "watch the action" },
    },
    waitingLines: [
      "the house waits. the house is patient.",
      "one seat taken. the house has already started a file.",
      "two of you. that's a game. the house is dealing.",
      "three. the house likes a full table — more to learn.",
      "four. the house is shuffling its questions.",
      "full table. the house is going to enjoy this.",
    ],
    tableWait: {
      answerer: "the house reads every word. take your time.",
      asker: "several answers on the table. only one is theirs. the house knows which.",
      locked: "locked in. the house is watching the caller's eyes.",
      deciding: "the answers are in. the house savors this part.",
      forging: "the house is writing. it has read every word you've ever dealt it.",
    },
  },
  zh: {
    tagline: "一堆答案。只有一个是真的。找出那一个。",
    dealIn: "开局发牌",
    sitDown: "入座",
    yourName: "你的名字",
    roomCode: "房间代码",
    enterCode: "输入 4 位房间代码",
    takeSeat: "占个座——开局",
    gameRunning: "牌局进行中——入座",
    connecting: "连接中……",
    rejoin: (code: string, name: string) => `重新加入 ${code}（${name}）`,
    language: "语言",
    howItWorks:
      "玩法：系统出题。你们中的一人私下作答。系统会用 ta 的语气编出好几个答案——猜的人要找出真话。",
    waitingForPlayers: "等待玩家",
    seated: (n: number) => `已入座 ${n} 人——需要 2 人开局。把代码分享给朋友`,
    seatedReady: (n: number) => `已入座 ${n} 人——可以开始了。把代码分享给朋友`,
    startRound: "开始本轮",
    startGame: "开始游戏",
    roundNum: (n: number) => `第 ${n} 轮`,
    weAsk: "提问",
    yourRealAnswer: "你的真实回答——没人看得见",
    typeHonest: "写下你的真心话……",
    left: (n: number) => `还能写 ${n} 字`,
    lockAnswer: "锁定回答",
    waitingFor: (name: string) => `等待 ${name} 作答……`,
    lockedInComposing: "已锁定。庄家正在编……",
    composingCard: (name: string) => `答案快好了——庄家正在替 ${name} 写牌……`,
    houseKnows: (parts: string) => `庄家掌握 ${parts}`,
    factOn: (n: number, name: string) => `${name} 的档案有 ${n} 条`,
    factS: () => `条`,
    pickRealOne: (name: string) => `其中一个是 ${name}——挑出真话`,
    tapAgain: "再点一次确认",
    answersLocked: "答案已封……",
    waitingCall: (name: string) => `已锁定——等 ${name} 开口判断……`,
    deciding: (name: string) => `答案齐了——${name} 正在抉择……`,
    verdict: (n: number) => `第 ${n} 轮——判定`,
    stampCalled: "识破",
    stampPlayed: "被骗",
    calledBluff: "识破了伪装",
    gotPlayed: "被骗了",
    pickedReal: "选中的是真话——",
    pickedFake: "选中的是假话——",
    takesPoint: "得分",
    realAnswer: "真话",
    theFake: "假的",
    callerPicked: "猜的人选了这张",
    nextRound: "下一轮",
    house: "庄家",
    table: "玩家",
    leave: "离开",
    stay: "留下",
    roundAborts: "离开会让所有人中断本轮——确定？",
    leaveRoom: "离开房间？",
    connLost: "连接断开——重连中……",
    reconnecting: "重连中……",
    lostRoom: "掉了——座位保留 30 分钟，点重新加入。",
    copyHint: "点击复制房间代码",
    copied: "已复制",
    youName: "你",
    soundOn: "声音开——点击静音",
    soundOff: "静音中——点击开启",
    roles: {
      asker: { label: "猜的人", hint: "识破伪装" },
      answerer: { label: "答的人", hint: "老实作答" },
      spectator: { label: "围观", hint: "看戏就好" },
    },
    waitingLines: [
      "庄家在等。庄家有耐心。",
      "落座一人。庄家已经建好了档案。",
      "两人到齐。成局了。庄家开始发牌。",
      "三位。庄家喜欢满桌——能学的更多。",
      "四位。庄家正在洗题。",
      "满桌了。庄家要开始享受了。",
    ],
    tableWait: {
      answerer: "庄家在读每一个字。慢慢来。",
      asker: "桌上好几个答案。只有一个出自本人。庄家知道是哪个。",
      locked: "已锁定。庄家盯着猜牌人的眼睛。",
      deciding: "答案都在桌上。庄家最享受这一刻。",
      forging: "庄家在写。你打过的每一个字它都读过。",
    },
  },
};

/** UI language persisted across visits; rooms may still override it. */
const LS_KEY = "ami:lang";

export function loadLang(): Lang {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw === "zh" || raw === "en") return raw;
  } catch {
    /* private mode */
  }
  // first visit: guess from the browser, zh for Chinese locales
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(LS_KEY, lang);
  } catch {
    /* private mode */
  }
}
