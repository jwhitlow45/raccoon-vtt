// @ts-nocheck
/*
 * The typed dice reader of commit ba0726c7 and all it needs, bundled into
 * one file by rolldown, without its comments. It is frozen: the tests hold
 * today's reader to it (frozenReader.test.ts), so a change here would hide
 * what they are for. It is for the update that brought amounts.ts, and goes
 * once this update is live, with frozenReader.test.ts and the readings
 * "before" in amounts.test.ts. The rolls that amounts.test.ts expects stay.
 */
const MODEL_SHAPE = {
  frames: 8,
  minSide: .25,
  maxSide: 4,
  boxMax: 100
};
const ABILITY_KEYS = [
  "str",
  "dex",
  "con",
  "int",
  "wis",
  "cha"
];
const LIMITS = {
  scenesPerRoom: 50,
  sceneCells: 200,
  tokensPerScene: 500,
  charactersPerRoom: 50,
  charactersPerPlayer: 3,
  companionsPerCharacter: 10,
  membersPerRoom: 50,
  templatesPerScene: 200,
  drawingsPerScene: 2e3,
  drawingPointValues: 2e3,
  drawingPointValuesPerScene: 1e5,
  labelsPerScene: 500,
  buildCellsPerOp: 2e3,
  fogDraftOpsPerScene: 500,
  handoutsPerRoom: 200,
  handoutPages: 100,
  handoutPagesPerRoom: 2e3,
  monstersPerRoom: 200,
  monsterBytes: 16384,
  monstersBytes: 1048576,
  srdImagesPerRoom: 400,
  savedEncountersPerRoom: 100,
  encounterRows: 2e3,
  companionBlockBytes: 16384,
  companionBlocksPerCharacter: 100,
  companionBlockBytesPerCharacter: 524288,
  companionBlocksPerRoom: 600,
  companionBlocksBytes: 3145728,
  companionBlockWriteBurst: 10,
  companionBlockWriteRefillMs: 6e3,
  pcStatsBytes: 12288,
  ddbSyncBytes: 6144,
  stateBytes: 8388608,
  projectedSceneBytes: 3145728,
  areaFeetMin: 5,
  areaFeetMax: 1e3,
  customTokenCellsMin: .5,
  customTokenCellsMax: 20,
  loadedRooms: 50,
  loadedRoomsPerCreatorIp: 10,
  freeWallsPerScene: 4e3,
  freeWallsPerOp: 500,
  freeWallsOpBytes: 49152,
  splitPairsPerScene: 1e5,
  splitPiecesPerScene: 5e3,
  pillarsPerScene: 1e3,
  doorsAndWindowsPerScene: 1e3,
  drawnEdgesPerScene: 2e4,
  stampsPerScene: 500,
  stampsPerOp: 100,
  lightsPerScene: 100,
  lightsPerOp: 100,
  phasesPerScene: 8,
  folderNameChars: 40,
  floorsPerScene: 8,
  floorNameChars: 40,
  floorLinksPerScene: 16,
  floorLinkSide: 4,
  openingSide: 8,
  fallsPerRoom: 10,
  thumbUploadBytes: 524288,
  thumbMaxPx: 320,
  partySourcesPerScene: 12,
  senseMaxFt: 150,
  senseMaxCells: 30,
  lightRadiusMaxCells: 24,
  litTokenLightsPerScene: 20,
  sightPiecesPerScene: 6e3,
  heightCellsPerOp: 2e3,
  sightHoldersPerScene: 6,
  memoryBytesPerLayer: 65536,
  journalPagesPerRoom: 200,
  journalBlocksPerPage: 100,
  journalBlockChars: 4e3,
  journalPageBytes: 32768,
  journalBytes: 1048576,
  pinsPerScene: 200,
  openRollsPerRoom: 20,
  castsPerMember: 3,
  openCastsPerRoom: 20,
  rollTargets: 50,
  rollChoices: 2,
  rollNoteChars: 80,
  rollDcMin: 1,
  rollDcMax: 50,
  rollTotalMin: -50,
  rollTotalMax: 100,
  tokensPerManyOp: 100,
  effectsPerManyOp: 100,
  outcomeTargets: 100,
  outcomeEffectsEach: 3,
  outcomeOpBytes: 57344,
  displaysPerRoom: 4,
  liveDisplayCodesPerRoom: 3,
  displayCodeMinutes: 10,
  displayCodeFailuresPer10Min: 20,
  displaySessionDays: 30,
  xcardMergeMs: 1e4,
  xcardPerSessionPerHour: 6,
  openverseAnonPerDay: 150,
  openverseAnonPerMinute: 15,
  openverseAnonPageSize: 20,
  openverseRegisteredPerDay: 5e3,
  openverseRegisteredPerMinute: 80,
  openverseRegisteredPageSize: 40,
  openverseMemberPerDay: 20,
  openverseRoomPerDay: 60,
  openverseIpPerDay: 150,
  creditAttributionChars: 400,
  logExportsPerHour: 10,
  logExportsPerIpPerHour: 60,
  logSessionGapHours: 4,
  adminLoginFailuresPer15Min: 5,
  adminLoginSiteFailuresPerHour: 50,
  adminSessionHours: 12,
  backupDailyKept: 7,
  backupWeeklyKept: 4,
  backupFreeFloorBytes: 2147483648,
  thumbUnusedDays: 1,
  orphanFileDays: 1,
  trashHours: 48,
  libraryDeleteMax: 500,
  diceRollsPerOp: 20,
  diceOpBytes: 3072,
  dicePerOp: 100,
  diceBatchesPerTag: 20,
  diceTermsPerFormula: 20,
  diceSidesMax: 1e3,
  diceNumberMax: 1e3,
  diceFormulaChars: 100,
  diceLabelChars: 60,
  diceExtraChars: 40,
  playerRollBurst: 20,
  playerRollRefillMs: 2e3,
  dmRollBurst: 100,
  dmRollRefillMs: 500,
  receiptLookupsPerHour: 60,
  receiptsPerDay: 1e4,
  receiptsPerPlayerDay: 2e3,
  receiptsDmFloor: 2e3,
  receiptDays: 7,
  attachDepth: 3,
  carriedPerToken: 8,
  groupTokens: 20,
  turnMounts: 8,
  trapsPerScene: 50,
  trapBytes: 9216,
  trapRects: 8,
  trapRectSide: 20,
  trapCells: 400,
  trapWireMin: .5,
  trapWireMax: 20,
  trapActions: 8,
  trapFindChecks: 2,
  trapDamageParts: 4,
  trapConditions: 3,
  trapMessageChars: 200,
  trapNoteChars: 1e3,
  trapDisarmChars: 200,
  trapCheckChars: 80,
  trapSpringTokens: 50,
  trapDuePerTrap: 3,
  trapDuePerRoom: 10,
  trapBy: 10,
  trapHits: 50,
  trapLogLines: 30,
  trapSeenLines: 20,
  trapLineBytes: 1536,
  dmLogLines: 200,
  apartLineBytes: 8192,
  whispersKept: 50,
  whispersPerRoom: 400,
  whisperBytesPerRoom: 655360,
  partyLinesKept: 50,
  partyLinesPerRoom: 400,
  partyLineBytesPerRoom: 655360,
  remindedShared: 1e3,
  remindedPerPlayer: 200,
  remindedDm: 1e3,
  remindedSharedBytes: 131072,
  remindedPerPlayerBytes: 24576,
  remindedDmBytes: 131072,
  usesPerActor: 16,
  dueUses: 16,
  useKeyChars: 64,
  useNameChars: 120,
  usesPerDay: 9,
  resourcesPerCharacter: 12,
  resourceNameChars: 40,
  resourceMax: 99,
  resourcePoolMax: 200,
  regenerateMax: 999,
  calendarMonths: 24,
  calendarMonthDays: 400,
  calendarYearDays: 1e3,
  calendarWeekDays: 14,
  calendarNameChars: 24,
  calendarEraChars: 12,
  clockSecondsMax: 0x9184e72a000,
  clockStepMax: 31536e5,
  clockDateChars: 120,
  effectSpanMax: 31536e3
};
const MiB = 1048576;
MODEL_SHAPE.frames, MODEL_SHAPE.minSide, MODEL_SHAPE.maxSide, MODEL_SHAPE.boxMax;
function n(value) {
  return value.toLocaleString("en-US");
}
`${LIMITS.membersPerRoom}${LIMITS.membersPerRoom + 1}`;
`${LIMITS.sightHoldersPerScene}`;
`${n(LIMITS.handoutPagesPerRoom)}`;
`${n(LIMITS.receiptsPerDay)}`;
`${n(LIMITS.receiptsPerPlayerDay)}`;
`${n(LIMITS.receiptsPerDay - LIMITS.receiptsDmFloor)}`;
"A".repeat(684);
const SEAT = {
  tokens: 33,
  ridingAreas: 20,
  freeAreas: 40,
  drawings: 400,
  pointValues: 4e4,
  rows: 40
};
`${n(SEAT.tokens)}`, `${n(SEAT.ridingAreas)}`, `${n(SEAT.freeAreas)}`, `${n(SEAT.drawings)}`, `${n(SEAT.pointValues)}`, `${n(SEAT.rows)}`;
const FLOORS = LIMITS.floorsPerScene;
const ASKS_PER_MEMBER_SCENE = LIMITS.castsPerMember * FLOORS;
const FAR = {
  tokens: LIMITS.tokensPerScene + LIMITS.membersPerRoom * SEAT.tokens,
  areas: LIMITS.templatesPerScene + LIMITS.membersPerRoom * (SEAT.ridingAreas + FLOORS * SEAT.freeAreas),
  drawings: LIMITS.drawingsPerScene + LIMITS.membersPerRoom * SEAT.drawings,
  pointValues: LIMITS.drawingPointValuesPerScene + LIMITS.membersPerRoom * SEAT.pointValues,
  rows: LIMITS.encounterRows + LIMITS.membersPerRoom * SEAT.rows,
  asks: roundUp(LIMITS.openCastsPerRoom, 50) + LIMITS.membersPerRoom * ASKS_PER_MEMBER_SCENE,
  sceneBytes: 2 * LIMITS.projectedSceneBytes,
  roomBytes: 11 * MiB,
  blocks: 2 * LIMITS.companionBlocksPerRoom,
  blockBytes: 2 * LIMITS.companionBlocksBytes,
  countStep: 50,
  byteStep: 262144
};
function roundUp(value, step) {
  return Math.ceil(value / step) * step;
}
FAR.rows, FAR.tokens;
const FORMULA_ERRORS = {
  dice: "Roll 1 to 100 dice, as 1d20+5.",
  sides: "Dice have 2 to 1,000 sides.",
  number: "Numbers go up to 1,000.",
  keep: "Keep 1 to all of the dice.",
  terms: "At most 20 parts in one roll.",
  sign: "End with dice or a number.",
  long: "That roll is too long.",
  tooMuch: "That is too much to roll at once. Roll fewer at a time.",
  label: "Label: 60 characters at most.",
  mode: "Adv or Dis needs one d20.",
  other: "Try 1d20+5 or 2d6+3 fire."
};
const SPACE = /[ \t]/;
const SIGN$1 = /[+\-\u2212]/;
const DICE_TERM = /^(\d*)d(\d+|%)(?:(kh|kl|dh|dl)(\d*))?/i;
const NUMBER_TERM = /^\d+/;
const CONTROL = /[\x00-\x08\x0A-\x1F\x7F-\x9F\u2028\u2029]/;
const MODES = "(?:adv(?:antage)?|dis(?:-?adv(?:antage)?)?)";
const MODE$1 = `(?<![\\p{L}\\p{N}'"\\u2018\\u201c])(?:(?:with|at|w)\\s+|w/\\s*)?${MODES}(?![\\p{L}\\p{N}'"\\u2019\\u201d]|(?<=\\bdis)-\\p{L})`;
const MODE_WORD = new RegExp(MODE$1, "giu");
const JOINING = "(?:and|or|nor|n|plus|minus|vs|versus|against)(?![\\p{L}\\p{N}])";
const MARK = "(?!(?<!vs)[.!?\\u2026]\\s)[^\\p{L}\\p{N},;:()[\\]{}]";
const JOIN = `(?:${MARK})*(?:${JOINING}(?:${MARK})*)*`;
const BLANK = "[\\s*_]*";
const HELD = `[([{]${BLANK}${MODE$1}${BLANK}[)\\]}]`;
const APART$1 = `(?!${BLANK}(?:[([{]|[)\\]}]${BLANK}${MODE$1}))`;
const MODES_JOINED = new RegExp(`${MODE$1}(?:${APART$1}(?:${BLANK}[)\\]}](?<=${HELD}))?${JOIN}(?:(?=${HELD})[([{]${BLANK})?${MODE$1})*`, "giu");
const OPENED = "[\\s([{*_~<>|#=]";
const REFUSED = new RegExp(`(?<![\\p{L}\\p{N}])(?:non?|not|never|without|w/o|(?:is|do|does|did|has|had|have|ca)n['\\u2019]?t)(?:${OPENED}+(?:any|longer|more|an?|the|my|had|has|have|with|at)){0,3}(?:${OPENED}|(?<=\\p{L})-)*$`, "iu");
const NT = "(?:\\p{L}+n['\\u2019]t|(?:do|does|did|is|are|was|were|has|have|had|ca|wo|would|could|should|ai)nt)";
const DENIED = `(?:${NT}|cannot|no\\s+longer|(?:(?:do|does|did|can|will|would)\\s+)?not)\\s+(?:appl(?:y|ies|ied|icable)|(?:count|work|help)(?:s|ed|ing)?)(?!\\p{L})`;
const UNDONE = new RegExp(`^[\\s()[\\]{}*_~<>|#=.,;:\\-\\u2013\\u2014]*(?:(?:is|are|was|were|has|been|now|already)\\s+){0,3}(?:${DENIED}|(?:cancel(?:s|l?ed)?|removed|lost|gone|negated|ignored|used\\s+up)(?!(?:${OPENED}+(?:by|the|my)){0,3}${OPENED}+${MODE$1})(?=\\s*(?:$|[()[\\]{}*_~.,;:!?+\\u2212\\u2013\\u2014]|-(?!\\p{L})|(?:by|from|due|because|since|for|now|out|each|this)\\b)))`, "iu");
const NEGATING = new RegExp(`(?<![\\p{L}\\p{N}])(?:no|not|none|nor|neither|never|cannot|without|w/o|${NT}|cancel\\p{L}*|lost|los(?:es?|ing)|gone|remov(?:e[sd]?|ing)|negat(?:e[sd]?|ing)|ignor(?:e[sd]?|ing)|drop\\p{L}*|expired|ended|over|used\\s+up)(?![\\p{L}\\p{N}])`, "iu");
const WHY = "because|since|if|unless|when|whenever|while|whilst|where|as|until|till|once|before|after|so";
const REASON = new RegExp(`(?<![\\p{L}\\p{N}])(?:${WHY}|from|for|by|due\\s+to|thanks\\s+to|given|on|against|vs|versus|to|of|in|inside|outside|at|with|near|beside|behind|between|around|under|below|above|through|via|using|during|except|and|although|though|whereas|that|who|which|but\\s+not?|over(?=\\s+(?:the|an?|my|your|his|its|our|their|him|her|it|them|you|me|us|this|that|those|these)(?!\\p{L})))(?![\\p{L}\\p{N}]).*$`, "iu");
const WHY_PART = new RegExp(`(?<![\\p{L}\\p{N}])(?:${WHY})(?![\\p{L}\\p{N}]).*$`, "iu");
const BUT = new RegExp(`(?<![\\p{L}\\p{N}])but(?![\\p{L}\\p{N}])(?!\\s+no\\s+(?!(?:longer|more)(?!\\p{L}))\\p{L}|\\s+not\\s+${MODE$1})`, "iu");
const ANY_MODE = new RegExp(MODE$1, "iu");
const ENDED = new RegExp(`(?<![\\p{L}\\p{N}])(?:${DENIED}|(?:cancel(?:s|l?ed)|used\\s+up|(?:${NT}|cannot|not|never)\\s+(?:used?|allowed|any\\s?more|this\\s+(?:time|turn|round)))(?!\\p{L})|(?:expired|ended|ignored?|dropped|removed|negated|lost|gone|over(?!\\s+(?:it|that)(?!\\p{L}))|no(?:\\s+(?:more|longer))?|not)(?:\\s+(?:it|that|now|already|here|early|(?:(?:last|this|an?|one|two|three|\\d+)\\s+)?(?:turn|round|minute)s?(?:\\s+ago)?))*[\\s.!?)\\]}*_]*$)`, "iu");
function refusedInside(text, at, end) {
  let depth = 0;
  let open = 0;
  for (let i = 0; i < at; i++) if (/[([{]/.test(text[i]) && depth++ === 0) open = i + 1;
  else if (/[)\]}]/.test(text[i]) && depth > 0) depth--;
  for (let i = at; i < end && depth > 0; i++) if (/[([{]/.test(text[i])) depth++;
  else if (/[)\]}]/.test(text[i])) depth--;
  if (depth === 0) return false;
  let close = end;
  for (; close < text.length; close++) if (/[([{]/.test(text[close])) depth++;
  else if (/[)\]}]/.test(text[close]) && --depth === 0) break;
  const before = text.slice(open, at).split(/[,;]/).at(-1);
  const [after] = text.slice(end, close).split(/[,;](?!\s*but(?!\p{L}))/iu);
  const [given, against = ""] = after.split(BUT);
  const other = [...before.matchAll(MODE_WORD)].at(-1);
  const otherEnd = other ? other.index + other[0].length : 0;
  const gone = (said) => NEGATING.test(said.replace(REASON, "")) || ENDED.test(said.replace(WHY_PART, ""));
  return NEGATING.test(before.slice(0, otherEnd)) || (other ? gone(before.slice(otherEnd)) : NEGATING.test(before)) || NEGATING.test(against.replace(ANY_MODE.test(against) ? REASON : WHY_PART, "")) || gone(given);
}
const CANNOT = "(?:(?:I|he|she|they|we)\\s+)?can(?:['\\u2019]?t|\\s?not)\\s+(?:sneak\\s+attack|see|hear|hit|attack|crit|move|hide|dash|fly|speak)";
const ASIDE_AHEAD = new RegExp(`(?<=[([{,;]\\s*)${CANNOT}(?:\\s+(?:me|him|her|them|it|the\\s+\\p{L}+))?\\s+but\\s*$`, "iu");
const ASIDE_BEHIND = new RegExp(`(?<=^(?:\\s+from\\s+help)?,?\\s+)but\\s+${CANNOT}(?=\\s*(?:$|[)\\]}]))`, "iu");
function onlyAside(text, at, end) {
  if (ANY_MODE.test(`${text.slice(0, at).split(/[([{,;]/).at(-1)}|${text.slice(end).split(/[)\]},;]/)[0]}`)) return false;
  const before = text.slice(0, at).replace(ASIDE_AHEAD, "");
  const mode = text.slice(at, end);
  return !refusedInside(before + mode + text.slice(end).replace(ASIDE_BEHIND, ""), before.length, before.length + mode.length);
}
function scan(text) {
  const terms = [];
  let i = 0;
  const skip = () => {
    const from = i;
    while (i < text.length && SPACE.test(text[i])) i++;
    return i > from;
  };
  const fail = (error, end = i) => ({
    terms,
    rest: text.slice(end),
    error
  });
  skip();
  let sign = 1;
  let signed = false;
  if (i < text.length && SIGN$1.test(text[i])) {
    sign = text[i] === "+" ? 1 : -1;
    signed = true;
    i++;
    skip();
  }
  for (;;) {
    const at = text.slice(i);
    const dice = DICE_TERM.exec(at);
    const number = dice ? null : NUMBER_TERM.exec(at);
    if (!dice && !number) return fail(signed ? FORMULA_ERRORS.sign : FORMULA_ERRORS.other);
    if (dice) {
      const count = dice[1] === "" ? 1 : Number(dice[1]);
      const sides = dice[2] === "%" ? 100 : Number(dice[2]);
      if (count < 1 || count > LIMITS.dicePerOp) return fail(FORMULA_ERRORS.dice);
      if (sides < 2 || sides > LIMITS.diceSidesMax) return fail(FORMULA_ERRORS.sides);
      const term = {
        kind: "dice",
        sign,
        count,
        sides
      };
      if (dice[3] !== void 0) {
        const how = dice[3].toLowerCase();
        const n = dice[4] === "" ? 1 : Number(dice[4]);
        const drop = how === "dh" || how === "dl";
        if (n < 1 || n > (drop ? count - 1 : count)) return fail(FORMULA_ERRORS.keep);
        term.keep = drop ? {
          high: how === "dl",
          n: count - n
        } : {
          high: how === "kh",
          n
        };
      }
      terms.push(term);
      i += dice[0].length;
    } else {
      const value = Number(number[0]);
      if (value > LIMITS.diceNumberMax) return fail(FORMULA_ERRORS.number);
      terms.push({
        kind: "number",
        sign,
        value
      });
      i += number[0].length;
    }
    if (terms.length > LIMITS.diceTermsPerFormula) return fail(FORMULA_ERRORS.terms);
    const end = i;
    const spaced = skip();
    if (i >= text.length) return {
      terms,
      rest: ""
    };
    if (SIGN$1.test(text[i])) {
      sign = text[i] === "+" ? 1 : -1;
      signed = true;
      i++;
      skip();
      continue;
    }
    if (!spaced) return fail(FORMULA_ERRORS.other, end);
    return {
      terms,
      rest: text.slice(end)
    };
  }
}
function checkWhole(terms, needsDie) {
  const dice = diceCount(terms);
  if (needsDie && dice === 0 || dice > LIMITS.dicePerOp) return {
    ok: false,
    error: FORMULA_ERRORS.dice
  };
  if (formatFormula(terms).length > LIMITS.diceFormulaChars) return {
    ok: false,
    error: FORMULA_ERRORS.long
  };
  return {
    ok: true,
    formula: terms
  };
}
function parseFormula(text) {
  if (CONTROL.test(text)) return {
    ok: false,
    error: FORMULA_ERRORS.other
  };
  const s = scan(text);
  if (s.error) return {
    ok: false,
    error: s.error
  };
  if (s.rest.trim() !== "") return {
    ok: false,
    error: FORMULA_ERRORS.other
  };
  return checkWhole(s.terms, true);
}
const GAP = "\0";
const BETWEEN_GAPS = "[^\\p{L}\\p{N}\\0()[\\]{}]*";
const AROUND_GAPS = [
  /[-*_~<>|#=]*\0[*_~<>|#=.!?]*/g,
  new RegExp(`\\0(?:${BETWEEN_GAPS}(?:${JOINING}${BETWEEN_GAPS})*\\0)+`, "giu"),
  /[([{]\s*[+\u2212]?\s*\0\s*[,;:]?\s*[)\]}]/g
];
function closeGaps(words) {
  let text = words;
  for (let before = ""; before !== text;) {
    before = text;
    for (const marks of AROUND_GAPS) text = text.replace(marks, GAP);
  }
  return text.replace(/(^\s*|[([{]\s*)\0\s*(?:[,;:/]|and\b|[-\u2013\u2014](?=\s*\p{L})(?!\s*d\d))?\s*/giu, "$1").replace(/(?:\s*(?:[,;:&/+\-\u2212\u2013\u2014]|\band\b))*\s*\0(?:[\s,;:]*(?=$|[)\]}])|(?=\s*[,;:]))/gi, "").replaceAll(GAP, " ");
}
function splitRollText(text) {
  if (CONTROL.test(text)) return {
    ok: false,
    error: FORMULA_ERRORS.other
  };
  const s = scan(text);
  if (s.error) return {
    ok: false,
    error: s.error
  };
  const whole = checkWhole(s.terms, true);
  if (!whole.ok) return whole;
  const sources = [];
  const words = closeGaps(s.rest.replace(MODES_JOINED, (said, at, all) => {
    const kinds = said.match(MODE_WORD).map((mode) => /dis/i.test(mode) ? "dis" : "adv");
    if (refusedInside(all, at, at + said.length) && !onlyAside(all, at, at + said.length) || REFUSED.test(all.slice(0, at))) return said;
    const undone = UNDONE.exec(all.slice(at + said.length))?.[0];
    const together = new Set(kinds).size > 1 || /cancels?$/i.test(undone ?? "") && sources.some((source) => source.kind !== kinds[0]);
    if (undone && !together) return said;
    for (const kind of kinds) sources.push({
      kind,
      from: "typed"
    });
    return said.replace(MODE_WORD, GAP);
  })).split(/[ \t]+/).filter(Boolean).join(" ");
  return {
    ok: true,
    formula: whole.formula,
    sources,
    words
  };
}
function applyMode(formula, mode) {
  const at = [];
  formula.forEach((t, i) => {
    if (t.kind === "dice" && t.sign === 1 && t.count === 1 && t.sides === 20 && !t.keep) at.push(i);
  });
  if (at.length !== 1) return {
    ok: false,
    error: FORMULA_ERRORS.mode
  };
  const out = formula.map((t, i) => i === at[0] ? {
    kind: "dice",
    sign: 1,
    count: 2,
    sides: 20,
    keep: {
      high: mode === "adv",
      n: 1
    }
  } : t);
  if (diceCount(out) > LIMITS.dicePerOp) return {
    ok: false,
    error: FORMULA_ERRORS.dice
  };
  if (formatFormula(out).length > LIMITS.diceFormulaChars) return {
    ok: false,
    error: FORMULA_ERRORS.long
  };
  return {
    ok: true,
    formula: out
  };
}
function termText(t) {
  if (t.kind === "number") return String(t.value);
  return `${t.count}d${t.sides}${t.keep ? `${t.keep.high ? "kh" : "kl"}${t.keep.n}` : ""}`;
}
function formatFormula(formula, mode) {
  let modeAt = -1;
  if (mode) modeAt = formula.findIndex((t) => t.kind === "dice" && t.sign === 1 && t.count === 2 && t.sides === 20 && t.keep?.n === 1 && t.keep.high === (mode === "adv"));
  const text = formula.map((t, i) => {
    const body = i === modeAt ? "1d20" : termText(t);
    if (i === 0) return t.sign === -1 ? `-${body}` : body;
    return `${t.sign === -1 ? "-" : "+"}${body}`;
  }).join("");
  return mode ? `${text} with ${mode === "adv" ? "Advantage" : "Disadvantage"}` : text;
}
function diceCount(formula) {
  let n = 0;
  for (const t of formula) if (t.kind === "dice") n += t.count;
  return n;
}
function formulaRange(formula) {
  let min = 0;
  let max = 0;
  for (const t of formula) {
    const lo = t.kind === "number" ? t.value : t.keep ? t.keep.n : t.count;
    const hi = t.kind === "number" ? t.value : lo * t.sides;
    if (t.sign === 1) {
      min += lo;
      max += hi;
    } else {
      min -= hi;
      max -= lo;
    }
  }
  return {
    min,
    max
  };
}
function resolveAdvantage(sources) {
  const adv = sources.some((s) => s.kind === "adv");
  const dis = sources.some((s) => s.kind === "dis");
  if (adv && !dis) return "adv";
  if (dis && !adv) return "dis";
}
function advantageFields(sources) {
  const mode = resolveAdvantage(sources);
  if (mode) return { mode };
  return sources.some((s) => s.kind === "adv") && sources.some((s) => s.kind === "dis") ? { cancelled: true } : {};
}
function acceptsRollMode(formula) {
  const parsed = parseFormula(formula);
  return parsed.ok && applyMode(parsed.formula, "adv").ok;
}
const DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder"
];
function damageTypeName(type) {
  return type.charAt(0).toUpperCase() + type.slice(1);
}
new RegExp(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.source, "g");
function cutText(text, max) {
  if (text.length <= max) return text;
  if (max <= 0) return "";
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 55296 && last <= 56319 ? max - 1 : max);
}
const ABILITY_NAMES = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma"
};
const ABILITY_ABBR = {
  str: "STR",
  dex: "DEX",
  con: "CON",
  int: "INT",
  wis: "WIS",
  cha: "CHA"
};
const SKILLS = {
  acrobatics: {
    name: "Acrobatics",
    ability: "dex"
  },
  "animal-handling": {
    name: "Animal Handling",
    ability: "wis"
  },
  arcana: {
    name: "Arcana",
    ability: "int"
  },
  athletics: {
    name: "Athletics",
    ability: "str"
  },
  deception: {
    name: "Deception",
    ability: "cha"
  },
  history: {
    name: "History",
    ability: "int"
  },
  insight: {
    name: "Insight",
    ability: "wis"
  },
  intimidation: {
    name: "Intimidation",
    ability: "cha"
  },
  investigation: {
    name: "Investigation",
    ability: "int"
  },
  medicine: {
    name: "Medicine",
    ability: "wis"
  },
  nature: {
    name: "Nature",
    ability: "int"
  },
  perception: {
    name: "Perception",
    ability: "wis"
  },
  performance: {
    name: "Performance",
    ability: "cha"
  },
  persuasion: {
    name: "Persuasion",
    ability: "cha"
  },
  religion: {
    name: "Religion",
    ability: "int"
  },
  "sleight-of-hand": {
    name: "Sleight of Hand",
    ability: "dex"
  },
  stealth: {
    name: "Stealth",
    ability: "dex"
  },
  survival: {
    name: "Survival",
    ability: "wis"
  }
};
const TYPE_WORDS = new Set(DAMAGE_TYPES);
function parseParts(text, fillType) {
  const trimmed = text.trim();
  if (!trimmed) return {
    ok: false,
    error: "Type the damage, or roll it."
  };
  const groups = [];
  let current = [];
  for (const piece of trimmed.split(/\s*\+\s*/)) {
    current.push(piece);
    if (/[a-z]$/i.test(piece)) {
      groups.push(current.join("+"));
      current = [];
    }
  }
  if (current.length > 0) groups.push(current.join("+"));
  const parts = [];
  for (const group of groups) {
    const m = /^(.*?)\s*([a-z]{3,})?$/i.exec(group.trim());
    const body = (m?.[1] ?? "").replace(/\s+/g, "");
    const word = m?.[2]?.toLowerCase();
    if (word !== void 0 && !TYPE_WORDS.has(word)) return {
      ok: false,
      error: `"${word}" is not a damage type. Try 8d6 Fire or 28 Fire.`
    };
    const type = word ?? fillType;
    if (/^\d+$/.test(body)) {
      const amount = Number(body);
      if (amount < 1 || amount > 1e5) return {
        ok: false,
        error: "Damage is 1 to 100,000."
      };
      parts.push(type ? {
        amount,
        type
      } : { amount });
      continue;
    }
    const parsed = parseFormula(body);
    if (!parsed.ok) return {
      ok: false,
      error: parsed.error
    };
    const formula = formatFormula(parsed.formula);
    parts.push(type ? {
      formula,
      type
    } : { formula });
  }
  return {
    ok: true,
    parts
  };
}
function distance(a, b, most) {
  let before = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      row.push(v);
      low = Math.min(low, v);
    }
    if (low > most) return most + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}
new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base"
});
const listed$1 = (words) => words.split(" ");
const HIGH = listed$1("highest best high higher better top largest biggest greater larger bigger max maximum greatest");
const LOW = listed$1("lowest worst low lower worse bottom smallest smaller min minimum");
const SIDES = new Map([...HIGH.map((word) => [word, "h"]), ...LOW.map((word) => [word, "l"])]);
const PLAIN_SIDES = new Set(listed$1("highest largest biggest lowest smallest"));
const VERB_SIDES = new Set(listed$1("greater larger bigger smaller max maximum min minimum"));
const COMPARED = /^(?:higher|better)$/;
const KEEPS = listed$1("keep keeps keeping take takes taking use uses using pick picks picking choose chooses choosing select selects selecting");
const DROPS = listed$1("drop drops dropping toss tosses tossing remove removes removing lose loses losing ignore ignores ignoring discard discards discarding exclude excludes excluding without w/o");
const VERBS = new Map([...KEEPS.map((word) => [word, "k"]), ...DROPS.map((word) => [word, "d"])]);
const PLAIN_VERBS = /^(?:keep|drop)/;
const NEGATIONS = new Set(listed$1("not don't dont never no without cannot can't"));
const NUMBERS = listed$1("one two three four five six seven eight nine ten");
const NUMBER_WORD = `(?:${NUMBERS.join("|")})`;
const REPEATS = /^(?:times?|sets?)$/;
const DICE_WORDS = new Set(listed$1("dice die roll rolls result results number numbers value values score scores one ones"));
const DONE = new Set(listed$1("dropped kept removed discarded ignored excluded lost taken used counts count only"));
const TYPES$1 = new Set(DAMAGE_TYPES);
const SUMS = listed$1("plus minus add adds adding subtract subtracts subtracting less");
const LINKS = new Set([
  ...listed$1("of for and or to in on at with from is are was then but by as when if per"),
  ...SUMS,
  ...TYPES$1
]);
const AMOUNTS = new Set(listed$1("of half all both couple pair few each every other others rest"));
const LIGHT = new Set([
  ...listed$1("the a an my your do only just very and or then but with of x × minus less except plus add"),
  ...NEGATIONS,
  ...VERBS.keys(),
  ...NUMBERS,
  ...DICE_WORDS,
  ...DONE,
  ...AMOUNTS,
  ...VERB_SIDES
]);
const SHORT = /^[kd][hl]?$/;
const OPENS = /^[([]$/;
const CLOSES = /^[)\]]$/;
const BREAKS = /^[,;]$/;
const SIGN = /^[+\-\u2212\u2013\u2014]$/;
const CLAUSE_STARTS = /^[,;()[\]]$/;
const TERM$1 = "(?:\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?|\\d+)";
const JOINT = "[+\\-\\u2212]|(?<=\\s)(?:plus|minus)(?:\\s+an?)?(?=\\s)";
const CHAIN = new RegExp(`(?<![\\p{L}\\p{N}])${TERM$1}(?:\\s*(?:${JOINT}|(?:&|(?<=\\s)(?:and|with)(?:\\s+an?)?(?=\\s))(?:\\s*(?:${JOINT}))?)\\s*${TERM$1})*(?![\\p{L}\\p{N}])`, "giu");
const DICE = /(\d*)d(\d+|%)((?:[kd][hl]\d*)?)/gi;
function chainsOf(text) {
  return [...text.matchAll(CHAIN)].map((chain) => ({
    at: chain.index,
    end: chain.index + chain[0].length,
    dice: [...chain[0].matchAll(DICE)].map((dice) => ({
      end: chain.index + dice.index + dice[0].length,
      count: Number(dice[1] || 1),
      sides: dice[2],
      form: dice[3].toLowerCase()
    }))
  })).filter((chain) => chain.dice.length > 0);
}
function tokensOf(text, from, to) {
  return [...text.slice(from, to).matchAll(/w\/o\b|(?<![\p{L}\d]|[+\-\u2212]\s*)(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*min\b|\p{L}+\d+(?!(?:dice|die)\b)\p{L}[\p{L}\p{N}]*|\p{L}[\p{L}'\u2019]*|\d+(?!(?:dice|die)\b)\p{L}[\p{L}\p{N}]*|\d+|\S/giu)].map((token) => {
    const word = token[0].toLowerCase().replace(/\u2019/g, "'");
    const n = /^\d+$/.test(word) ? Number(word) : NUMBERS.includes(word) ? NUMBERS.indexOf(word) + 1 : void 0;
    return {
      at: from + token.index,
      end: from + token.index + token[0].length,
      word,
      ...n !== void 0 ? { n } : {}
    };
  });
}
function keptOf(count, form) {
  const n = Number(form.slice(2) || 1);
  return `${/^(?:kh|dl)/.test(form) ? "highest" : "lowest"} ${form.startsWith("k") ? n : count - n}`;
}
const repeats = (tokens, i) => tokens[i]?.n !== void 0 && REPEATS.test(tokens[i + 1]?.word ?? "");
function saidAt(tokens, i) {
  let at = i;
  const take = (read) => {
    const got = tokens[at] ? read(tokens[at]) : void 0;
    if (got !== void 0) at++;
    return got;
  };
  const number = () => repeats(tokens, at) ? void 0 : take((token) => token.n);
  const short = take((token) => SHORT.test(token.word) ? token.word : void 0);
  if (short !== void 0) {
    const tight = tokens[at]?.at === tokens[at - 1].end;
    const n = number();
    if (n === 0 || n === void 0 && short.length === 1) return null;
    const [verb, side] = [short[0], short[1] ?? (short[0] === "k" ? "h" : "l")];
    return {
      verb,
      side,
      ...n !== void 0 ? { n } : {},
      firm: tight && n !== void 0,
      whole: true,
      sure: true,
      short: true,
      next: at
    };
  }
  const verb = take((token) => VERBS.get(token.word));
  if (verb && tokens[at]?.word === "-" && tokens[at].at === tokens[at - 1].end) at++;
  take((token) => token.word === "the" ? true : void 0);
  const before = number();
  const word = tokens[at]?.word ?? "";
  const side = take((token) => SIDES.get(token.word));
  if (side === void 0) return null;
  const sure = /^(?:highest|best)$/.test(word);
  if (!verb && (VERB_SIDES.has(word) || COMPARED.test(word) || !sure && (tokens[at - 2]?.word === "one" || /^ones?$/.test(tokens[at]?.word ?? "")))) return null;
  if (/^(?:max|min)(?:imum)?$/.test(word) && (before ?? tokens[at]?.n) !== void 0) return null;
  const n = before ?? number();
  const dice = take((token) => DICE_WORDS.has(token.word) ? true : void 0) ?? false;
  return {
    ...verb ? { verb } : {},
    side,
    ...n !== void 0 ? { n } : {},
    firm: PLAIN_VERBS.test(tokens[i].word),
    whole: PLAIN_SIDES.has(word) || n !== void 0 || dice,
    sure,
    short: false,
    next: at
  };
}
const inName = (token) => token !== void 0 && token.n === void 0 && /^\p{L}/u.test(token.word) && !SIDES.has(token.word) && !LINKS.has(token.word) && !LIGHT.has(token.word) && !SHORT.test(token.word);
const counts$1 = (token) => token.n !== void 0 || AMOUNTS.has(token.word);
const adds = (token) => token !== void 0 && (SUMS.includes(token.word) || SIGN.test(token.word));
const about = (token) => LINKS.has(token.word) || LIGHT.has(token.word) || CLAUSE_STARTS.test(token.word) || SIGN.test(token.word);
function countsOn(tokens, i) {
  let at = i;
  while (tokens[at] && !counts$1(tokens[at]) && about(tokens[at])) at++;
  const token = tokens[at];
  if (!token || !counts$1(token) || inName(tokens[at + 1])) return false;
  const next = tokens[at + 1]?.word ?? "";
  const right = tokens.slice(i, at - 1).every((word) => BREAKS.test(word.word) || /^(?:and|with|then|but|&)$/.test(word.word) || TYPES$1.has(word.word));
  return !(token.n !== void 0 && at > i && adds(tokens[at - 1]) && (right ? !LIGHT.has(next) || LINKS.has(next) : !/^\p{L}/u.test(next))) || countsOn(tokens, at + 1);
}
function leadOf(tokens, i) {
  let from = i;
  while (from > 0 && !CLAUSE_STARTS.test(tokens[from - 1].word)) from--;
  return tokens.slice(from, i);
}
const startsClause = (lead) => lead.every((word) => /^(?:and|then|but)$/.test(word.word));
function placeOf(text, chain, next, many) {
  const open = chain.dice.filter((dice) => dice.form === "");
  const meant = chain.dice.length === 1 || open.length === 0 ? chain.dice.at(-1) : open.length === 1 ? open[0] : null;
  const more = chain.dice.filter((dice) => dice.count > 1);
  const sum = text.slice(chain.at, chain.end);
  const amount = /(?<![\p{L}\p{N}])\d+$/u.exec(sum)?.[0];
  const loose = /(?:[+\-\u2212]|plus|minus)\s*\d+$/i.test(sum) ? /^\s+d\s+\d+(?![\p{L}\p{N}])/iu.exec(text.slice(chain.end)) : null;
  let tokens = tokensOf(text, chain.end + (loose?.[0].length ?? 0), next?.at ?? text.length);
  const word = tokens.findLast((token) => token.word !== "the")?.word ?? "";
  const led = next && (SIDES.has(word) || SHORT.test(word) || VERBS.has(word)) ? /^\d+(?=\s*([+\-\u2212]|plus|minus|&|and|with))/i.exec(text.slice(next.at, next.end)) : null;
  if (led) tokens = tokensOf(text, chain.end, next.at + led[0].length);
  return {
    text,
    chain,
    next,
    meant,
    tokens,
    goesOn: next !== void 0 && (led === null || /^(?:&|and|with)$/i.test(led[1])),
    several: more.length > 0,
    most: more.find((dice) => dice.form === "") ?? more[0] ?? many ?? chain.dice[0],
    others: many !== void 0,
    amount: amount === void 0 ? void 0 : Number(amount)
  };
}
const NAME = { write: "For a name, use quotes." };
function bothForms(dice, verb, side, n) {
  const count = Math.max(2, dice.count);
  const other = side === "h" ? "l" : "h";
  const [keep, drop] = n === void 0 || n < 1 || n >= count ? [`kh${count - 1}`, "dl1"] : verb === void 0 && side === "l" ? [`kl${n}`, `dl${n}`] : verb === "d" ? [`k${other}${count - n}`, `d${side}${n}`] : [`k${side}${n}`, `d${other}${count - n}`];
  const typed = `${count}d${dice.sides}`;
  const words = `Keep: ${typed}${keep}. Drop: ${typed}${drop}.`;
  return {
    write: words.length > 30 ? `Keep with ${keep}, drop with ${drop}.` : words,
    keep: `${typed}${keep}`
  };
}
const verbIn = (words) => words.flatMap(({ word }) => VERBS.get(word) ?? (/^(?:minus|less|except|not)$/.test(word) ? "d" : [])).at(-1);
function refusal({ tokens, most, amount }, i) {
  const token = tokens[i];
  const said = saidAt(tokens, i);
  const verb = said?.verb ?? verbIn([...leadOf(tokens, i), token]);
  const side = said?.side ?? SIDES.get(token.word) ?? (verb === "d" ? "l" : "h");
  const numbers = tokens.flatMap((word, at) => word.n === void 0 || word.n > most.count || repeats(tokens, at) || adds(tokens[at - 1]) ? [] : [word.n]);
  const beside = SIDES.has(token.word) ? leadOf(tokens, i).at(-1)?.n : void 0;
  const own = (beside !== void 0 && beside <= most.count ? beside : void 0) ?? (verb || i > 0 ? void 0 : amount) ?? said?.n ?? (VERBS.has(token.word) ? tokens.slice(i + 1).find((word) => word.word !== "the")?.n : void 0);
  return bothForms(most, verb, side, most.form !== "" || tokens.filter((word) => SIDES.has(word.word)).length > 1 || tokens.some((word) => word.word !== "of" && AMOUNTS.has(word.word)) ? void 0 : own ?? (numbers.length === 0 ? 1 : numbers.length === 1 ? numbers[0] : void 0));
}
function written({ text }, dice, form, from, to) {
  const same = dice.form !== "" && keptOf(dice.count, dice.form) === keptOf(dice.count, form);
  if (dice.form !== "" && !same) return null;
  const between = text.slice(dice.end, from).replace(/(?:\s*(?:[,;([]|(?<=\s)(?:[-\u2212\u2013\u2014]|and|then|but)))*\s*$/iu, "");
  return { text: `${text.slice(0, dice.end)}${same ? "" : form}${between}${text.slice(to).replace(/^(?=[^\s])/u, " ")}` };
}
const plainLetter = ({ text, chain, amount }, letter) => amount === void 0 && (letter === letter.toLowerCase() || !text.slice(chain.at, chain.end).includes("d"));
function shortDie(place) {
  const { text, next, tokens, meant, most, several } = place;
  const die = next && /^(d)(\d+)/i.exec(text.slice(next.at, next.end));
  if (die && place.amount !== void 0 && tokens.length === 0 && Number(die[2]) > 1) return null;
  if (!die || !several || !tokens.every((token) => BREAKS.test(token.word) || OPENS.test(token.word))) return null;
  const [end, n] = [next.at + die[0].length, Number(die[2])];
  const close = tokens.some((token) => OPENS.test(token.word)) ? /^\s*[)\]]/.exec(text.slice(end))?.[0].length : 0;
  return (n === 1 && meant && meant.count > 1 && close !== void 0 && plainLetter(place, die[1]) ? written(place, meant, "dl1", tokens[0]?.at ?? next.at, end + close) : null) ?? (n < most.count ? bothForms(most, "d", "l", n) : null);
}
const TAKEN_OUT = /(?:^| )(?:minus|less|except|all but)(?: the)?$/;
const DASHED = /^[-\u2212\u2013\u2014](?: the)?$/;
const inCompound = (tokens, i) => SIDES.has(tokens[i].word) && !PLAIN_SIDES.has(tokens[i].word) && tokens[i + 1]?.word === "-" && tokens[i + 1].at === tokens[i].end && tokens[i + 2]?.at === tokens[i + 1].end && inName(tokens[i + 2]);
function leftOpen({ text, chain, goesOn, tokens, most }, said, i, last, closed) {
  const tail = tokens[last];
  const [before, lead] = [tokens.slice(0, i), leadOf(tokens, i)];
  if (!tail && goesOn) return true;
  if (lead.some((word) => NEGATIONS.has(word.word))) return true;
  if (/(?:&|\b(?:and|with))\s*\d+$/i.test(text.slice(chain.at, chain.end))) return true;
  if (before.some(counts$1) && before.every((word) => counts$1(word) || about(word))) return true;
  if (countsOn(tokens, last)) return true;
  const dashed = said.verb !== void 0 && lead.length === 1 && /^[-\u2212\u2013\u2014]$/.test(lead[0].word);
  if (!(said.firm && (tokens[i].word.length > 1 || startsClause(lead))) && !((startsClause(lead) || dashed) && (!tail || closed || BREAKS.test(tail.word) || OPENS.test(tail.word) || adds(tail)))) return true;
  if (!tail) return false;
  if (counts$1(tail) || /^[:*/=)\]]$/.test(tail.word) || DONE.has(tail.word) && tail.word !== "only") return true;
  if (closed) return false;
  if (tail.word === "-" && tail.at === tokens[last - 1].end && said.n === void 0 && !DICE_WORDS.has(tokens[last - 1].word) && (inName(tokens[last + 1]) || (tokens[last + 1]?.n ?? Infinity) <= most.count)) return true;
  return inName(tail) && (lead.some(inName) || !said.whole);
}
function readAt(place, i) {
  const { tokens, meant, amount } = place;
  const said = saidAt(tokens, i);
  if (!said || !meant) return null;
  if (!said.verb && (i === 0 && amount !== void 0 || said.side === "l" || said.n === void 0 && !said.sure)) return null;
  if (said.short && tokens[i].word.length === 1 && !plainLetter(place, place.text[tokens[i].at])) return null;
  const opened = i > 0 && OPENS.test(tokens[i - 1].word);
  const closed = opened && CLOSES.test(tokens[said.next]?.word ?? "");
  const last = said.next + (closed ? 1 : 0);
  if (opened !== closed || leftOpen(place, said, i, last, closed)) return null;
  const n = said.n ?? 1;
  if (meant.count < 2) {
    if (!said.verb || said.short && said.n === void 0) return null;
    if (place.others) return refusal(place, i);
    if (!said.short && n === 1) return { write: meant.sides === "20" && !/\d\s*[x\u00d7]?\s*$/i.test(place.text.slice(0, place.chain.at)) ? `Write 2d20${said.verb}${said.side}1.` : FORMULA_ERRORS.keep };
  }
  return written(place, meant, `${said.verb ?? "k"}${said.side}${n}`, tokens[i].at, tokens[last - 1].end);
}
function doubtAt(place, i) {
  const { tokens, most } = place;
  const { word, end } = tokens[i];
  const [lead, after] = [leadOf(tokens, i), tokens[i + 1]];
  const few = (token) => token?.n !== void 0 && token.n > 0 && token.n <= most.count;
  const light = lead.every((token) => LIGHT.has(token.word) || token.n !== void 0 || SIGN.test(token.word) || /^[&:]$/.test(token.word));
  if (SIDES.has(word)) {
    const verbAt = lead.findLastIndex((token) => VERBS.has(token.word));
    const counted = few(lead.at(-1)) || few(after);
    const spoken = lead.map((token) => token.word).join(" ");
    const takenOut = TAKEN_OUT.test(spoken);
    if (/^(?:max|min)(?:imum)?$/.test(word) && after?.n !== void 0 && inName(tokens[i + 2]) && /^(?:choose|pick|select)/.test(lead.at(-1)?.word ?? "")) return null;
    if (VERB_SIDES.has(word) && !takenOut && !tokens.slice(i + 1, i + 3).some((token) => DICE_WORDS.has(token.word)) && !(verbAt >= 0 && lead.slice(verbAt).every((token) => LIGHT.has(token.word) || token.n !== void 0 || SIGN.test(token.word)))) return null;
    if (takenOut || SIDES.get(word) === "l" && DASHED.test(spoken)) return light || !inName(after) ? refusal(place, i) : NAME;
    if (inName(after)) {
      if (counted && light) return refusal(place, i);
      return verbAt >= 0 && lead.slice(verbAt).every((token) => LIGHT.has(token.word) || token.n !== void 0 || token.word === "-") ? NAME : null;
    }
    if (light || verbAt >= 0 || counted || lead.at(-1)?.word === "of" || after !== void 0 && (DONE.has(after.word) || DICE_WORDS.has(after.word))) return refusal(place, i);
    return PLAIN_SIDES.has(word) || lead.at(-1)?.word === "the" ? NAME : null;
  }
  if (SHORT.test(word) || /^[hl]$/.test(word)) {
    const tight = after !== void 0 && after.at === end;
    return (word.length === 2 ? light || few(after) : few(after) && (/^[hl]$/.test(word) ? light && tight : startsClause(lead) || tight && (light || plainLetter(place, place.text[tokens[i].at])))) ? refusal(place, i) : null;
  }
  if (!VERBS.has(word)) return null;
  if (/^(?:(?:a|any|another) (?:die|dice)|the die)$/.test(`${after?.word} ${tokens[i + 2]?.word}`)) return refusal(place, i);
  const at = after?.word === "the" ? i + 2 : i + 1;
  if (tokens[at]?.n === void 0 || SIDES.has(tokens[at + 1]?.word ?? "")) return null;
  const plain = PLAIN_VERBS.test(word);
  if (inName(tokens[at + 1])) return startsClause(lead) && plain && few(tokens[at]) ? VERBS.get(word) === "k" ? refusal(place, i) : NAME : null;
  return plain || few(tokens[at]) ? refusal(place, i) : null;
}
function stepAfter(place) {
  const { tokens, several } = place;
  const die = shortDie(place);
  if (die) return die;
  for (let i = 0; i < tokens.length; i++) {
    if (inCompound(tokens, i)) continue;
    const step = readAt(place, i) ?? (several ? doubtAt(place, i) : null);
    if (step) return step;
  }
  return null;
}
const MODE = new RegExp(`^${MODES}$`);
function askD20(text) {
  const loose = chainsOf(text).flatMap((chain) => chain.dice.filter((dice) => dice.sides === "20" && dice.form === ""));
  const count = loose.reduce((sum, dice) => sum + dice.count, 0);
  if (count < 2) return null;
  const tokens = tokensOf(text, 0, text.length);
  const i = tokens.findIndex((token) => SIDES.has(token.word));
  if (i < 0) return tokens.some((token) => MODE.test(token.word)) ? FORMULA_ERRORS.mode : null;
  const most = loose.find((dice) => dice.count > 1) ?? {
    ...loose[0],
    count
  };
  const lead = leadOf(tokens, i);
  const n = [lead.at(-1)?.n, tokens[i + 1]?.n].find((beside) => beside !== void 0 && beside <= most.count) ?? 1;
  const { keep, write } = bothForms(most, verbIn(lead), SIDES.get(tokens[i].word), n);
  const either = `${keep}. For a name, use quotes.`;
  return tokens.some(inName) && either.length <= 33 ? either : write;
}
const TIGHT = /(?<![\p{L}\p{N}])(\d*d(?:\d+|%))([kd])([hl]?)(\d*)(?![\p{L}\p{N}])/giu;
const NUMBER_APART = new RegExp(`(?<![\\p{L}\\p{N}])(\\d*d(?:\\d+|%)[kd][hl])\\s+(\\d+|${NUMBER_WORD})(?![\\p{L}\\p{N}]|\\s+(?:times?|sets?)\\b)`, "giu");
const MANY = `(?:[2-9]|[1-9]\\d{1,2}|${NUMBERS.slice(1).join("|")})`;
const OFTEN_ENDS = `(?=\\s*(?:$|[,;.)\\]]|(?:for|of|each|keep|drop|stats|scores|ability|rolls|[([]?(?:(?:with|at|w)\\s+|w/\\s*)?${MODES})\\b))`;
const REPEATED = new RegExp(`(?<![\\p{L}\\p{N}.])(?:${MANY}\\s*(?:times|sets|[x\\u00d7])|(?:[x\\u00d7]|(?<![\\p{L}\\p{N}][\\s,(]+\\d+\\s)[x\\u00d7]\\s+)${MANY}|(?<=\\brepeat(?:ed)?\\s+)${MANY}|(?<![+\\-\\u2212]\\s*)${MANY}(?=\\s+(?:ability\\s+)?(?:stats|scores)\\b)|twice)${OFTEN_ENDS}`, "iu");
const ROLLS = new RegExp(`(?<![\\p{L}\\p{N}.]|[+\\-\\u2212]\\s*)(?:(\\p{L}+)\\s+)?(${MANY})\\s+rolls${OFTEN_ENDS}(\\s*(?:keep|drop)\\b)?`, "giu");
const numberOf = (word) => NUMBERS.indexOf(word.toLowerCase()) + 1 || Number(word) || 0;
function oftenIn(text) {
  const dice = chainsOf(text).flatMap((chain) => chain.dice);
  if (dice.length === 0) return null;
  const said = REPEATED.exec(text)?.[0];
  if (said) return said;
  const rolled = dice.reduce((n, die) => n + die.count, 0);
  for (const [, before = "", many = "", kept] of text.matchAll(ROLLS)) {
    const word = before.toLowerCase();
    if (/^(?:next|last|first|other)$/.test(word)) continue;
    if (!(SIDES.has(word) || VERBS.has(word) || SHORT.test(word) || /^(?:of|the)$/.test(word) || kept) || numberOf(many) > rolled) return many;
  }
  return null;
}
function keepWords(typed) {
  let text = typed.replace(TIGHT, (_, dice, verb, side, n) => `${dice}${verb}${side || (verb.toLowerCase() === "k" ? "h" : "l")}${n}`).replace(NUMBER_APART, (_, dice, n) => `${dice}${numberOf(n)}`);
  const often = oftenIn(text);
  if (often) return {
    text,
    write: `One roll at a time, not ${often.replace(/^\p{L}+/u, (word) => String(numberOf(word) || word))}.`
  };
  read: for (;;) {
    const chains = chainsOf(text);
    let many;
    for (const [i, chain] of chains.entries()) {
      const step = stepAfter(placeOf(text, chain, chains[i + 1], many));
      if (step && "write" in step) return {
        text,
        write: askD20(text) ?? step.write
      };
      if (step) {
        text = step.text;
        continue read;
      }
      many ??= chain.dice.find((dice) => dice.count > 1);
    }
    const ask = askD20(text);
    return ask ? {
      text,
      write: ask
    } : { text };
  }
}
const DAMAGE_WORD = /\b(?:damage|dmg)\b/i;
new RegExp(`, (?:${DAMAGE_TYPES.join("|")})$`, "i");
Object.fromEntries(ABILITY_KEYS.map((a) => [a, ABILITY_ABBR[a].charAt(0) + ABILITY_ABBR[a].slice(1).toLowerCase()]));
const SPACED = /(?:([+\-\u2212]|(?<![\p{L}\p{N}])(?:plus|minus)(?=\s))(\s*))?(?<![\p{L}\p{N}.])(\d+)(\s*)d(\s*)(\d+|%)((?:[kd][hl]?\d*)?)(?![\p{L}\p{N}])/giu;
const STARTS = /^\d+(?:\s+d|d\s)/i;
const STARTS_D20 = /^\d*\s*d\s*20(?!\d)/i;
const ANY_D20 = /d\s*20(?!\d)/i;
const AMOUNT = /(?:^|[+\-\u2212]\s*|(?<![\p{L}\p{N}])(?:plus|minus)\s+)\d+(?![\p{L}\p{N}]|\s*d\s*(?:\d|%))/giu;
const NAMED_NUMBER = /(?<!\p{L})\p{L}{2,}\s+\d+\s*$/iu;
const TABLE_AHEAD = /^\s*(?:\S+\s+){0,3}(?:table|chart|list)\b/i;
const DICE_AMONG = /(?<![\p{L}\p{N}])(?<!\ba?d&)(\d*)d(\d+|%)(?:[kd][hl]\d*)?(?:\s*[+\-\u2212]\s*\d+(?!\d*d))?/giu;
const AGAINST = /\b(?:vs?\.?|versus|against)\s+(?:(?:a|an|the)\s+)?$|\bsav(?:e|es|ing)\b.*\b(?:vs?|versus|against|or|for|from|to)\b[^+,;&]*$/i;
function holdsThreat(words) {
  const said = words.replace(/(?<=\d)\s+(?=d\s*[\d%])|(?<=(?<!\p{L})d)\s+(?=[\d%])/giu, "");
  return [...said.matchAll(DICE_AMONG)].some((die) => AGAINST.test(said.slice(0, die.index)));
}
const threatNext = (before, sides) => sides !== "20" && ANY_D20.test(before) && AGAINST.test(before) && !holdsThreat(before);
const ONE_THREAT = /(?<![\p{L}\p{N}.]|\d\s+)d\s+(\d+|%)(?![\p{L}\p{N}])/giu;
function counts(typed, before, n, sides, spaces, apart) {
  const d20 = STARTS_D20.test(typed);
  const amount = [...before.matchAll(AMOUNT)].at(-1);
  const threat = holdsThreat(before);
  if (STARTS.test(typed)) return spaces === "" || !d20 || amount || n === 1 || threat ? "dice" : "either";
  if (threat) return "amount";
  if (spaces === "") return "dice";
  if (d20 && sides === 20) return "amount";
  if (!apart || !amount || NAMED_NUMBER.test(before)) return "either";
  return !/\s/.test(amount[0]) || /\p{L}/u.test(before.slice(amount.index + amount[0].length)) ? "dice" : "either";
}
function spacedDice(text) {
  const typed = text.trimStart().replace(ONE_THREAT, (die, sides, at, all) => threatNext(all.slice(0, at), sides) ? `d${sides}` : die);
  let write;
  const joined = (all) => typed.replace(SPACED, (dice, sign, space, n, spaces, _, sides, keep, at) => {
    const tight = `${sign ?? ""}${space ?? ""}${n}d${sides}${keep}`;
    const before = typed.slice(0, at);
    if (sign === void 0) return STARTS.test(typed) || threatNext(before, sides) ? tight : dice;
    const meant = counts(typed, before, Number(n), Number(sides), spaces, space !== "" && /\s$/.test(before));
    if (meant === "dice" || all && meant === "either") return tight;
    if (meant === "amount" || !STARTS.test(typed) && TABLE_AHEAD.test(typed.slice(at + dice.length))) return dice;
    if (!parseFormula(`${n}d${sides}${keep}`).ok) return dice.replace(/d\s+/i, "d");
    const mark = /^(?:\+|plus)$/i.test(sign) ? "+" : "-";
    const ways = [`${n}d${sides}${keep}`, `${n}+d${sides}${keep}`].filter((way) => parseFormula(way).ok);
    write ??= `Write ${ways.map((way) => mark + way).join(" or ")}.`;
    return dice;
  });
  const read = joined(false);
  return write === void 0 ? { text: read } : {
    text: read,
    either: {
      text: joined(true),
      write
    }
  };
}
const DASH$1 = "[\\-\\u2212\\u2013\\u2014]";
const held = (words) => `(?:[([{]\\s*${words}\\s*[)\\]}]|${words})`;
const SAID = held(`(?:(?:no|not|without|w/o)\\s+(?:any\\s+)?)?${MODES_JOINED.source}`);
const DIE = "\\d*\\s*d\\s*[\\d%]";
const D20 = "1?\\s*(?<!\\p{L})d\\s*20(?!\\d)";
const BONUS = `[+\\-\\u2212]\\s*\\d+(?!\\d|\\s*d\\s*[\\d%])(?!.*${D20})`;
const AHEAD = new RegExp(`^\\s*(${SAID}(?:\\s*[,;]\\s*${SAID})*)\\s*(?:[.,;:/|]|${DASH$1}(?=\\s*${D20}))?\\s*(?=$|\\+?\\s*${DIE}|${BONUS})`, "iu");
const MEANT = new RegExp(`^(?:$|${BONUS})`, "iu");
const STUCK = new RegExp(`^\\s*${MODES}(?=\\d*d[\\d%])`, "iu");
const NAMED = "<[^\\s<>][^<>]*[^\\s<>]>";
const SIGNS = {
  ">": "adv",
  "<": "dis"
};
const ADDED$1 = "[+\\-\\u2212]\\s*\\d+(?![\\p{L}\\p{N}]|\\s*d\\s*\\d)";
const SIGN_AHEAD = new RegExp(`^\\s*(?!${NAMED})([<>])(?!${DASH$1})(?=\\s*(?:$|[\\p{L}\\p{N}+]|${DASH$1}\\s*\\d))`, "iu");
const SIGN_ADDED = `([<>])(?!${DASH$1}\\s)(?=\\s*${ADDED$1})`;
const SIGN_NEXT = new RegExp(`^(?!\\s+<\\S[^<>]*\\p{L}[^<>]*(?<![\\s\\-])>(?![\\p{L}\\p{N}\\-]|\\s*\\d))\\s*${SIGN_ADDED}`, "iu");
const SIGN_LAST = /(?<=^|[\s\p{L}\p{N}%)\]},.!?'"\u2019\u201d])(?<![<>](?:\s*|[^\s\d<>]{1,2}))(<|(?<!<[^<>]*)>)\s*$/u;
const NEXT = new RegExp(`^(?:(?:[,;:/|&]\\s*)?(?=${held(MODES_JOINED.source)})|[,;:/|&]\\s*(?=${SAID}(?!\\S))|([<>])(?=\\s*$)|${SIGN_ADDED})`, "iu");
const listed = (mode) => `${mode}(?:\\s*[,;]\\s*${mode})*`;
const BONUS_NEXT = new RegExp(`^\\s*(?:[,;:/|&]\\s*)?${listed(`(?:[([{]\\s*${listed(MODES_JOINED.source)}\\s*[)\\]}]|${MODES_JOINED.source})`)}(?<space>\\s*)(?:${ADDED$1}|minus\\s+\\d+(?=\\s+\\p{L}))`, "iu");
const GLUED = /^((?:[+\-\u2212]\s*\d+(?:d\d+)?\s*)*[+\-\u2212]\s*\d+(?:d\d+)?)([,;:])/i;
const wordOf = (_, sign) => ` ${SIGNS[sign]}`;
function modesAhead(text) {
  const apart = text.replace(/\s+/g, " ").replace(SIGN_AHEAD, (_, sign) => `${wordOf(_, sign)} `).replace(STUCK, "$& ");
  const ahead = AHEAD.exec(apart);
  if (!ahead) return null;
  const rest = apart.slice(ahead[0].length);
  const meant = MEANT.test(rest);
  return {
    said: ahead[1],
    rest: meant ? `1d20${rest}` : rest,
    meant
  };
}
function modesApart(text) {
  const { rest } = scan(text);
  const next = NEXT.exec(rest);
  const formula = text.slice(0, text.length - rest.length).replace(/[+\-\u2212]\s*$/, "");
  const sign = next?.[1] ?? next?.[2];
  if (!next || sign && formula.length + rest.length < text.length) return text;
  return `${formula} ${sign ? wordOf("", sign) : ""}${rest.slice(next[0].length)}`;
}
function signsRead(text) {
  const { terms, rest } = scan(text);
  if (!acceptsRollMode(formatFormula(terms))) return { text };
  const said = text.slice(0, text.length - rest.length) + rest.replace(SIGN_NEXT, wordOf);
  const last = SIGN_LAST.exec(said);
  return last ? {
    text: said.slice(0, last.index).replace(/[\s,;:]+$/, ""),
    last: {
      kind: SIGNS[last[1]],
      from: "typed"
    }
  } : { text: said };
}
function splitTyped(text) {
  const read = splitRollText(text);
  const typed = scan(text);
  const next = BONUS_NEXT.exec(typed.rest);
  if (!read.ok || !next || next.groups?.space && typed.terms.some((term) => term.kind === "number")) return read;
  const { terms, rest, error } = scan(`${formatFormula(read.formula)} ${read.words.replace(/^[,;:/|&]\s*/, "").replace(/^minus\s+/i, "-").replace(GLUED, (_, sum, mark) => mark === ":" ? `${sum} ` : `${sum} ${mark}`)}`);
  if (error) return read;
  const whole = parseFormula(formatFormula(terms));
  return whole.ok ? {
    ...read,
    formula: whole.formula,
    words: rest.trim()
  } : whole;
}
function modesSaid(said) {
  const read = splitRollText(`1d20 ${said}`);
  return read.ok ? read : {
    sources: [],
    words: said
  };
}
function readingOf(text, pressed = []) {
  if (text.trim() === "") return null;
  const read = typedRolls(text);
  if (!read.ok) return read;
  const shown = [];
  let [min, max] = [0, 0];
  for (const roll of read.rolls) {
    const parsed = parseFormula(roll.formula);
    const { mode } = advantageFields([...roll.sources ?? [], ...acceptsRollMode(roll.formula) ? pressed : []]);
    const applied = parsed.ok && mode ? applyMode(parsed.formula, mode) : parsed;
    if (!applied.ok) return {
      ok: false,
      error: applied.error
    };
    const lies = formulaRange(applied.formula);
    min += lies.min;
    max += lies.max;
    shown.push(`${formatFormula(applied.formula, mode)}${read.rolls.length > 1 && roll.type ? ` ${damageTypeName(roll.type)}` : ""}`);
  }
  const label = read.rolls.length === 1 && read.rolls[0].label !== void 0 ? `, ${read.rolls[0].label}` : "";
  const range = `: ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}`;
  return {
    ok: true,
    text: `${shown.join(" + ")}${label}${range}`,
    range,
    ...read.asks ? { asks: read.asks } : {}
  };
}
function typeWord(word) {
  const read = parseParts(`1 ${word}`);
  return read.ok ? read.parts[0]?.type : void 0;
}
function wordsType(label) {
  const words = label.match(/[\p{L}-]+/gu) ?? [];
  const named = words.map(typeWord);
  const type = named[named.findIndex((type, i) => type !== void 0 && (i === words.length - 1 || DAMAGE_WORD.test(words[i + 1])))];
  return named.every((other) => other === void 0 || other === type) ? type : void 0;
}
const TYPES = DAMAGE_TYPES.join("|");
const DICE_NEXT = "(?:\\d+\\s*[+\\-\\u2212]\\s*)*\\d*d(?:\\d|%)";
const NUMBER_NEXT = "(?!\\d+(?:st|nd|rd|th)\\b)\\d";
const COMMA = "(?:[,;]|(?!(?<=\\ba?d)&d)&)";
const APART = `(?:\\s|${COMMA}|and\\b|with\\b)`;
const TYPE_AHEAD = new RegExp(`^(${TYPES})\\b(?:\\s+(?:damage|dmg)\\b)?`, "i");
const AMOUNT_AHEAD = new RegExp([
  `^\\s*[+\\-\\u2212]\\s*${NUMBER_NEXT}`,
  `^${APART}+(?!\\+[1-3]\\s+(?!(?:and|plus|with|damage|dmg|${TYPES})\\b)\\p{L})[+\\-\\u2212]\\s*${NUMBER_NEXT}`,
  `^(?:${APART}|plus\\b)*\\d+\\s+(?:${TYPES})\\b`
].join("|"), "iu");
const JOIN_AHEAD = new RegExp(`^(${APART}*)(?:([+\\-\\u2212])\\s*(?:(?:an?|the|my)\\s+)?(?=${NUMBER_NEXT}|d\\d|d%)|(?:(?:an?|the|my)\\s+)?(?=${DICE_NEXT})|(?=\\d+\\s+(?:${TYPES})\\b))`, "i");
const JOIN_LATER = new RegExp([
  `(?:\\s*(?:\\+|${COMMA})|\\s+(?:and|with)\\b|\\s+[-\\u2212])(?:\\s|\\+|${COMMA}|and\\b)*(?:(?:an?|the|my)\\s+)?(?=\\d*d(?:\\d|%))`,
  `(?:\\s*${COMMA}|\\s+(?:and|with)\\b)\\s*(?:(?:an?|the|my)\\s+)?(?=(?:[+\\-\\u2212]\\s*)?(?:${DICE_NEXT}|\\d+\\s+(?:${TYPES})\\b))`,
  `(?:\\s+(?:and|with)\\b)?\\s*\\+(?!\\s*\\d+(?:st|nd|rd|th)\\b)(?=\\s+\\d|[4-9]|\\d\\d)|(?<=\\))\\s*\\+(?=\\d)`,
  `(?:(?:\\s+(?:and|with)\\b)?\\s+|\\s*${COMMA}\\s*)[-\\u2212]\\s*(?=\\d+\\s*(?:$|[+,;&]|(?:and|with)\\b)|${DICE_NEXT})`
].join("|"), "gi");
const MAGIC_AHEAD = new RegExp(`^${APART}*\\+[1-3]\\s+(?!(?:and|plus|with|${TYPES})\\b)\\p{L}`, "iu");
const AMOUNT_LATER = new RegExp(`(?:[,;&]|\\s[-\\u2212]|\\b(?:and|plus|with)\\b|\\b(?:${TYPES})\\b.*(?=\\+))\\s*(?:[+\\-\\u2212]\\s*)?\\d+\\s+(?:${TYPES})\\b`, "i");
const HEAL_WORDS = /\b(?:heal\w*|temp\w*|hp|hit points?)\b/i;
const ADDED = /(?:[+\-\u2212,;&]|\b(?:and|plus|with))\s*(?:(?:a|an|the|my)\s+)?$/i;
const INSTEAD = /\b(?:or|instead of)\s+(?:(?:a|an|the)\s+)?$/i;
const TIME_AHEAD = /^\s*(?:rounds?|turns?|minutes?|hours?|days?|weeks?)\b/i;
const SLIP = [
  `\\d[\\dlox?]*d+(?!ays?\\b)[\\p{L}\\d?]*`,
  `(?:an?\\s*|[liox?])?d+\\d`,
  `(?:(?:an?|the|my)\\s+)?(?:[\\dliox?]*d+(?:[lio]?[\\dx?#]|\\p{L})?|\\d*\\p{L}?d(?!c)\\p{L}?(?:\\d+|%))(?=${`(?:\\s*[+\\-\\u2212]\\s*\\d+)*\\s+(?:${TYPES})\\b`})`
].join("|");
const NEAR_DICE = new RegExp(`(?:\\+|(?<=^|[\\s,;&])[-\\u2212]|\\b(?:plus|minus)\\b)\\s*(?:${SLIP}|(?:(?:an?|the|my)\\s+)?(?!\\d+(?:st|nd|rd|th)\\b)(?=[\\p{L}\\d?]*[\\d%])(?=[\\d?]*\\p{L})|[x?]*d+(?:[x?#]+|(?![aceijmoru])\\p{L})?(?![\\p{L}\\p{N}'\\u2019.]|\\s?&|[-/]\\p{L}))|(?:${COMMA}|\\b(?:and|with)\\b)\\s*(?:${SLIP})`, "iu");
const DASH = "[-\\u2212\\u2013\\u2014]";
const SUM_WORD = "(?:plus|minus|add(?:s|ing)?|subtract(?:s|ing)?|less)";
const SIGN_LEFT = new RegExp(`(?:\\+|${DASH}|\\b${SUM_WORD}\\b(?!-\\p{L}))(?=\\s*(?:(?:(?:an?|the|my|another)\\s+)?(?:${NUMBER_NEXT}|d\\d|d%)|\\+|${DASH}|(?:plus|minus)\\b))|(?:\\+|(?<![\\p{L}\\p{N}])${DASH}|\\b${SUM_WORD}\\s)\\s*(?:(?:an?|the|my|another)\\s+)?${NUMBER_WORD}\\b`, "giu");
const MAGIC = /(?<!\d\s*)\+[1-3]\b(?:(?<=(?<!\p{L})(?!(?:and|with)\b)\p{L}.*)|(?=\s+\p{L}))/giu;
const SPAN = new RegExp(`(?<!\\d|[+]|${DASH})(\\d+)(\\s*)${DASH}\\s*(\\d+)`, "g");
const COUNTED = new RegExp(`^(?:${DASH}|minus)\\s*(?:(?:an?|the|my)\\s+)?(?:\\d+[^\\s\\d+,;&]*|${NUMBER_WORD})\\s+(?!(?:and|or|but|then|with|plus|minus|dice|die|kept|dropped)\\b)\\p{L}`, "iu");
const SIGN_WORD = /\b(plus|minus)\s*(?=((?:(?:an?|the|my)\s+)?\d*d(?:\d|%))|\d)/gi;
const signOf = (word) => word.toLowerCase() === "plus" ? "+ " : "- ";
const TERM = "(?:\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?|\\d+)";
const SIGN_WORD_IN_FORMULA = new RegExp(`^(\\s*(?:[+\\-\\u2212]\\s*)?(?:${TERM}(?:\\s*[+\\-\\u2212]\\s*${TERM})*\\s+)?)(plus|minus)\\s*(?=${TERM}(?![\\p{L}\\p{N}]))`, "iu");
function signedText(text) {
  let signed = text;
  for (;;) {
    const next = signed.replace(SIGN_WORD_IN_FORMULA, (_, before, word) => before + signOf(word));
    if (next === signed) return signed;
    signed = next;
  }
}
const QUOTED = /"[^"]+"|\u201c[^\u201d]+\u201d|(?<![\p{L}\p{N}])\u2018(?:[^\u2019]|(?<=\p{L})\u2019(?=\p{L}))+\u2019(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(?:[^']|(?<=\p{L})'(?=\p{L}))+'(?![\p{L}\p{N}])/gu;
const BRACKETS = /\[[^[\]]*\]|\{[^{}]*\}|\([^()]*\)|(?<=\s)<(?!\s)[^<>]+>(?!\s*\d)/g;
const NAME_LETTER = 40960;
const NAME_LETTERS = /([\ua000-\ua0ff])\1*/g;
const REMARK_LETTER = 41216;
const REMARK_LETTERS = /([\ua100-\ua1ff])\1*/g;
const SIGNED_NUMBER = new RegExp(`(\\+|${DASH})\\s*(\\d+)(?![\\p{L}\\d])`, "gu");
const OWN_PART = `(?:${[
  ...ABILITY_KEYS,
  ...Object.values(ABILITY_NAMES),
  ...Object.values(SKILLS).map(({ name }) => name),
  "prof",
  "proficiency",
  "PB",
  "mod",
  "modifier",
  "(?:spell\\s+)?attack",
  "to[\\s-]+hit",
  "sav(?:e|ing\\s+throw)",
  "check"
].join("|")})`;
const OWN_NAMES = new RegExp(`(?<!\\p{L})${OWN_PART}(?:(?:\\s*[/&+,]\\s*|\\s+(?:and\\s+)?)${OWN_PART})*(?:\\s+bonus)?(?!\\p{L})`, "giu");
const SMALL_WORDS = /(?<!\p{L})(?:the|an?|your|my|its|of|from|for|to|incl(?:uding|udes)?)(?!\p{L})/giu;
const ONLY_NUMBERS = /^[^\p{L}\d+#]*#(?:[^\p{L}\d+#]*(?:and[^\p{L}\d+#]*)?#)*[^\p{L}\d+#]*$/iu;
const SUM_LAST = new RegExp(`(?:(?<=(?:^|,)\\s*)(?:\\d+\\s*[+\\-\\u2212]\\s*)+|(?<![\\p{L}\\p{N}.]))\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?(?:\\s*[+\\-\\u2212]\\s*${TERM})*(?=(?:\\s+(?:${TYPES}))?\\s*$)`, "iu");
function explains(before, noted) {
  const said = noted.replace(SIGNED_NUMBER, "#");
  const rest = said.replace(OWN_NAMES, " ");
  if (rest === said || !ONLY_NUMBERS.test(rest.replace(SMALL_WORDS, " "))) return false;
  const signed = [...noted.matchAll(SIGNED_NUMBER)].map(([, sign, digits]) => (sign === "+" ? 1 : -1) * Number(digits));
  const last = parseFormula(SUM_LAST.exec(before)?.[0] ?? "");
  if (!last.ok) return false;
  const own = last.formula.flatMap((term) => term.kind === "number" ? [term.sign * term.value] : []);
  if (own.length === 0) return false;
  const read = rollsFrom(readText(before), (words) => words);
  const sum = formatFormula(last.formula);
  if (!read.ok || !read.rolls.some(({ formula }) => formula === sum || formula.endsWith(`+${sum}`) || formula.endsWith(`-${sum}`))) return false;
  const total = (numbers) => numbers.reduce((all, n) => all + n, 0);
  const ends = last.formula.at(-1).kind === "number" ? own.at(-1) : void 0;
  return signed.length === 1 && signed[0] === ends || total(signed) === total(own);
}
function typedText(typed) {
  const names = [];
  const remarks = [];
  const taken = typed.search(/[\ua000-\ua1ff]/) >= 0;
  const mask = (of, letter, words) => taken || of.length > 255 ? words : String.fromCharCode(letter + of.push(words) - 1).repeat(words.length);
  const quoted = typed.replace(QUOTED, (quote) => typeWord(quote.slice(1, -1).trim()) !== void 0 ? quote : mask(names, NAME_LETTER, quote));
  const masked = quoted.replace(BRACKETS, (words, at) => explains(quoted.slice(0, at), words.slice(1, -1)) ? words[0] + mask(remarks, REMARK_LETTER, words.slice(1, -1)) + words.at(-1) : words);
  const unmask = (of, first, letters, words) => of.length === 0 ? words : words.replace(letters, (run, letter) => of[letter.charCodeAt(0) - first]?.slice(0, run.length) ?? run);
  return {
    ...readText(masked),
    shown: (words) => unmask(names, NAME_LETTER, NAME_LETTERS, unmask(remarks, REMARK_LETTER, REMARK_LETTERS, words))
  };
}
function readText(masked) {
  const front = modesAhead(masked);
  const ahead = front ? modesSaid(front.said) : {
    sources: [],
    words: ""
  };
  const { text, either } = spacedDice(signedText(front?.rest ?? masked));
  const read = (spaced) => {
    const { text, last } = signsRead(modesApart(spaced));
    const kept = keepWords(text);
    return {
      ...kept,
      text: signedText(kept.text),
      ...front || last ? { apart: {
        ...ahead,
        sources: [...ahead.sources, ...last ? [last] : []]
      } } : {}
    };
  };
  return {
    ...read(text),
    ...either ? { either: {
      ...read(either.text),
      ask: either.write
    } } : {}
  };
}
function signedWords(words) {
  return words.replace(SIGN_WORD, (typed, word, dice, at) => dice === void 0 && holdsThreat(words.slice(0, at)) ? typed : signOf(word));
}
const PART_IN_REMARK = new RegExp(`^\\(+\\s*(?:(?:[+\\-\\u2212]|${SUM_WORD}\\b)\\s*)?(?:(?:an?|the|my|another)\\s+)?(?:\\d*d(?:\\d|%)|\\d+(?![\\p{L}\\d]))`, "iu");
const OPERATOR_BEFORE = new RegExp(`(?:\\+|${DASH}|\\b${SUM_WORD})\\s*$`, "i");
const MASKED_REMARK = /[[{<][\ua100-\ua1ff]+[\]}>]/g;
function noRemarks(words) {
  const said = words.replace(MASKED_REMARK, (remark) => " ".repeat(remark.length));
  return said.replace(/\([^)]*\)/g, (remark, at) => OPERATOR_BEFORE.test(said.slice(0, at)) && PART_IN_REMARK.test(remark) ? remark.replace(/[()]/g, " ") : " ".repeat(remark.length));
}
function holdsMore(words, rolled) {
  const said = signedWords(noRemarks(words));
  const sizes = new Set(rolled.map((term) => term.kind === "dice" ? term.sides : 0));
  let left = "";
  let end = 0;
  let threat = false;
  for (const dice of said.matchAll(DICE_AMONG)) {
    const before = said.slice(0, dice.index);
    const after = said.slice(dice.index + dice[0].length);
    const sides = dice[2] === "%" ? 100 : Number(dice[2]);
    if (!threat || !TYPE_AHEAD.test(after.trimStart())) {
      if (ADDED.test(before)) return true;
      if (AGAINST.test(before)) {
        if (!sizes.has(20) || sides === 20) return true;
        threat = true;
      } else if (!(dice[1] === "" && (TABLE_AHEAD.test(after) || sizes.has(sides) && said.trim() !== dice[0] && !TYPE_AHEAD.test(after.trimStart()))) && !INSTEAD.test(before) && !TIME_AHEAD.test(after)) return true;
    }
    left += `${said.slice(end, dice.index)} `;
    end = dice.index + dice[0].length;
  }
  left += said.slice(end);
  const type = TYPE_AHEAD.exec(left);
  const less = /(?:^|(\d*)\s|[,;&])[-\u2212]\s*(\d+)\s*$/.exec(left);
  if (NEAR_DICE.test(left) || type && AMOUNT_AHEAD.test(left.slice(type[0].length))) return true;
  if (!isTest(rolled) && AMOUNT_LATER.test(left)) return true;
  if (less && (!less[1] || Number(less[2]) <= Number(less[1]))) return true;
  if (/^\s*\+\d+\s*(?:$|[^\s\p{L}\d])/u.test(words)) return true;
  return [...left.matchAll(/\+(\s*)(?!\d+(?:st|nd|rd|th)\b)(\d+)/gi)].some(([, space, n]) => space !== "" || Number(n) > 3);
}
function signLeft(words, end, alone) {
  const said = noRemarks(words);
  const kept = new Set([...said.matchAll(SPAN)].flatMap((span) => Number(span[3]) > Number(span[1]) ? [span.index + span[1].length + span[2].length] : []));
  for (const item of said.matchAll(MAGIC)) kept.add(item.index);
  let against = said.length;
  for (const dice of said.matchAll(DICE_AMONG)) {
    if (AGAINST.test(said.slice(0, dice.index))) against = Math.min(against, dice.index);
    for (let at = dice.index; at < dice.index + dice[0].length; at++) kept.add(at);
  }
  const left = [...said.matchAll(SIGN_LEFT)].map((sign) => sign.index).filter((at) => at < Math.min(end, against) && !kept.has(at));
  const [at] = left;
  if (at === void 0) return -1;
  const joins = /\p{L}-\d$/u.test(said.slice(0, at + 2)) || /\p{L}/u.test(said.slice(0, at)) && COUNTED.test(said.slice(at)) && !/^(?:[a-z]+|\S)\s*\(/i.test(words.slice(at)) && !/[\ua100-\ua1ff][\]}>]\s*$/.test(words.slice(0, at));
  return alone && left.length === 1 && joins ? -1 : at;
}
const NO_SLIPS = new Set([
  "acrid aid amid arid avid",
  "clod cod coed cola cole colt cond cord could",
  "fare farce file fine fir fired firer fires firm five fore forced forces forge forme forte",
  "narcotic necrosis nepotic neurotic",
  "peering perking piecing prison psych psyche psychics psychotic",
  "radial radian radians radiance radiate radiantly rampant reliant",
  "scathing slacking slagging slamming slanting slapping slating slaying smashing splashing swashing swishing",
  "tender thinker thinner thumper thunderer tinder tuner"
].flatMap((line) => line.split(" ")));
function nearType(said) {
  const word = said.toLowerCase();
  if (NO_SLIPS.has(word)) return void 0;
  const letters = (of) => [...of].sort().join("");
  const named = /^\p{Lu}\p{Ll}/u.test(said);
  return DAMAGE_TYPES.find((type) => {
    const most = type.length >= 7 ? 2 : 1;
    const off = word[0] === type[0] ? distance(word, type, most) : 0;
    return off > 0 && off <= most && !(named && type.length < 6 && word.length === type.length && letters(word) !== letters(type));
  });
}
const meant = (word) => `Did you mean ${word}?`;
function askedType(label) {
  const words = label.match(/[\p{L}-]+/gu) ?? [];
  if (words.some((word) => typeWord(word) !== void 0)) return void 0;
  return words.flatMap((word, i) => i === words.length - 1 || DAMAGE_WORD.test(words[i + 1]) ? nearType(word) ?? [] : [])[0];
}
function nextPart(words) {
  for (const join of words.matchAll(JOIN_LATER)) {
    const from = /\d+$/.exec(words.slice(0, join.index));
    const to = /^\s+[-\u2212]\s*(\d+)(?!d)\b/i.exec(words.slice(join.index));
    if (!from || !to || Number(to[1]) <= Number(from[0])) return join.index;
  }
  return -1;
}
function takenAway(terms) {
  return terms[0].sign === -1 && (terms.find((term) => term.kind === "dice") ?? terms[0]).sign === -1;
}
function madeOf(part) {
  const name = part.name ?? "";
  return TIME_AHEAD.test(name) ? "time" : HEAL_WORDS.test(name) ? "healing" : DAMAGE_WORD.test(name) ? "damage" : void 0;
}
function nameType(words, part) {
  if (holdsMore(words, part.terms)) return null;
  if (isTest(part.terms)) return void 0;
  const said = (words.match(/[\p{L}-]+/gu) ?? []).filter((word) => !DAMAGE_WORD.test(word));
  const types = new Set([...part.type ? [part.type] : [], ...said.flatMap((word) => typeWord(word) ?? [])]);
  if (types.size > 1) return null;
  const [type] = types;
  const near = type === void 0 ? said.flatMap((word) => nearType(word) ?? [])[0] : void 0;
  return near ? { near } : type;
}
function refused(why, from) {
  return {
    ok: false,
    error: `${why}: ${from.trim().length > 16 ? `${cutText(from.trim(), 15)}…` : from.trim()}`
  };
}
const unread = (from) => refused("Not understood", from);
function isTest(terms) {
  return acceptsRollMode(formatFormula(terms.map((term) => term.kind === "dice" && term.sides === 20 && term.keep?.n === 1 ? {
    ...term,
    count: 1,
    keep: void 0
  } : term)));
}
const D20_FIRST = {
  ok: false,
  error: "Two rolls. Roll the d20 first."
};
const ONE_AT_A_TIME = {
  ok: false,
  error: "Roll these one at a time."
};
function rollsApart(parts) {
  const dice = parts.filter((part) => diceCount(part.terms) > 0);
  const tests = dice.filter((part) => isTest(part.terms));
  if (tests.length > 1) return ONE_AT_A_TIME;
  const apart = dice.some((part) => part !== tests[0] && (!part.added || part.type !== void 0 || ["damage", "healing"].includes(madeOf(part) ?? "")));
  if (tests.length === 1) return apart ? D20_FIRST : null;
  return dice.some((part) => part !== parts[0] && !part.added) ? ONE_AT_A_TIME : null;
}
function severalRolls(first, words) {
  const parts = [{ terms: first }];
  const test = isTest(first);
  let rest = signedWords(words.replace(/(?<=[\d%](?:[kd][hl])?)[,;&]/gi, " $&"));
  for (;;) {
    const part = parts.at(-1);
    const typed = test && part === parts[0] ? null : TYPE_AHEAD.exec(rest);
    if (typed) {
      if (takenAway(part.terms)) return unread(rest);
      part.type = typed[1].toLowerCase();
      part.said = typed[0];
      rest = rest.slice(typed[0].length);
      if (MAGIC_AHEAD.test(rest)) return unread(rest);
    }
    if (rest.trim() !== "" && !JOIN_AHEAD.test(rest)) {
      const next = nextPart(rest);
      const name = next < 0 ? rest : rest.slice(0, next);
      const type = nameType(name, part);
      const slip = rest.replace(/\([^)]*\)/g, (remark) => " ".repeat(remark.length)).search(NEAR_DICE);
      if (slip >= 0 && slip < name.length || !part.added && diceCount(part.terms) === 0 || type && takenAway(part.terms)) return unread(rest);
      if (type === null) {
        const dice = test && part === parts[0] ? [...name.matchAll(DICE_AMONG)].find((other) => !AGAINST.test(name.slice(0, other.index)) && !/\(\s*[+\-\u2212]?\s*$/.test(name.slice(0, other.index))) : void 0;
        const other = parseFormula(dice?.[0] ?? "");
        return !dice ? unread(rest) : other.ok && isTest(other.formula) ? ONE_AT_A_TIME : D20_FIRST;
      }
      if (typeof type === "object") return {
        ok: false,
        error: meant(type.near),
        asks: meant(type.near)
      };
      const left = signLeft(rest, name.length, false);
      if (left >= 0) return unread(rest.slice(left));
      if (type) part.type = type;
      part.name = name.replace(/^[\s,;&+]+|[\s,;&]+$/g, "").trim().replace(/^\(([^()]*)\)$/, "$1");
      rest = rest.slice(name.length);
    }
    if (rest.trim() === "") break;
    const join = JOIN_AHEAD.exec(rest);
    const read = join ? scan(rest.slice(join[0].length)) : null;
    if (!join || !read || read.error || read.terms.length === 0) return unread(rest);
    const [head, ...more] = read.terms;
    const [, apart, operator] = join;
    const terms = operator === void 0 || operator === "+" ? read.terms : [{
      ...head,
      sign: head.sign === 1 ? -1 : 1
    }, ...more];
    const dice = operator === void 0 || apart.trim() !== "" ? 0 : Math.max(0, terms.findIndex((term) => term.kind === "dice"));
    part.terms = [...part.terms, ...terms.slice(0, dice)];
    parts.push({
      terms: terms.slice(dice),
      added: operator !== void 0,
      flat: terms[0].kind === "number"
    });
    rest = read.rest.trimStart();
  }
  let type = parts.find((part) => part.type)?.type;
  if (!type) return addedRolls(parts) ?? rollsApart(parts) ?? unread(words);
  if (parts.some((part) => isTest(part.terms))) return rollsApart(parts) ?? unread(words);
  const other = parts.find((part) => madeOf(part) === "time" || madeOf(part) === "healing");
  if (other) return unread(other.name);
  if (parts[0].name !== void 0 && !parts[0].type) return refused("Needs a type", parts[0].name);
  const byType = new Map();
  for (const part of parts) {
    type = part.type ?? type;
    byType.set(type, [...byType.get(type) ?? [], ...part.terms]);
  }
  const types = [...byType.keys()].map(damageTypeName);
  const named = [...new Set(parts.flatMap((part) => part.name ?? []))].join(", ");
  const all = byType.size === 1 ? parts.find((part) => part.said)?.said ?? types[0] : `${types.slice(0, -1).join(", ")} and ${types.at(-1)} damage`;
  const tails = byType.size === 1 ? [""] : types.map((name) => `, ${name}`);
  const head = [...named ? [`${all} (${named})`] : [], all].find((text) => tails.every((tail) => `${text}${tail}`.length <= LIMITS.diceLabelChars)) ?? "Damage";
  const rolls = [];
  for (const [of, terms] of byType) {
    const formula = parseFormula(formatFormula(terms));
    if (!formula.ok) return {
      ok: false,
      error: diceCount(terms) === 0 ? `Needs dice: ${formatFormula(terms)} ${damageTypeName(of)}` : formula.error
    };
    rolls.push({
      formula: formatFormula(formula.formula),
      label: `${head}${tails[rolls.length]}`,
      type: of,
      sources: []
    });
  }
  return {
    ok: true,
    rolls
  };
}
function addedRolls(parts) {
  const [first, ...more] = parts;
  const test = isTest(first.terms);
  const kind = test ? void 0 : madeOf(first);
  let before = first;
  for (const part of more) {
    const made = madeOf(part);
    const name = before.name ?? "";
    if (!part.added || isTest(part.terms)) return null;
    if (name.search(DICE_AMONG) >= 0 || part.flat && /(?<!\+)\b\d+$/.test(name)) return null;
    if (made !== void 0 && made !== kind && (made !== "damage" || test || kind !== void 0)) return null;
    before = part;
  }
  const sum = parseFormula(formatFormula(parts.flatMap((part) => part.terms)));
  if (!sum.ok) return sum;
  const label = [...new Set(parts.flatMap((part) => part.name || []))].join(", ");
  if (label.length > LIMITS.diceLabelChars) return {
    ok: false,
    error: FORMULA_ERRORS.label
  };
  return {
    ok: true,
    rolls: [{
      formula: formatFormula(sum.formula),
      sources: [],
      ...label ? { label } : {}
    }]
  };
}
function typedRolls(typed) {
  const read = rollsAsTyped(typed);
  const slip = rollSlip(typed, read);
  if (slip === void 0) return read;
  return read.ok ? {
    ...read,
    asks: meant(slip)
  } : {
    ok: false,
    error: meant(slip),
    asks: meant(slip)
  };
}
function sameDice(a, b) {
  const dice = (read) => JSON.stringify(read.ok ? read.rolls.map(({ formula, sources }) => [formula, sources]) : read.error);
  return dice(a) === dice(b);
}
const ROLL_WORDS = [
  ["lowest", 1],
  ["highest", 2],
  ["advantage", 2],
  ["disadvantage", 2]
];
const NO_ROLL_SLIPS = new Set("advantaged advantages disadvantaged disadvantages hickest higher highers highish highmost highness highs hippest hugest hughes".split(" "));
function rollSlip(typed, read) {
  for (const { 0: said, index } of typed.matchAll(/(?<![\p{L}\p{N}])\p{L}{5,}(?![\p{L}\p{N}])/gu)) {
    const word = said.toLowerCase();
    if (NO_ROLL_SLIPS.has(word)) continue;
    const [right] = ROLL_WORDS.find(([right, most]) => word[0] === right[0] && distance(word, right, most) <= most) ?? [];
    if (right !== void 0 && !sameDice(read, rollsAsTyped(typed.slice(0, index) + right + typed.slice(index + said.length)))) return right;
  }
}
function rollsAsTyped(typed) {
  const { either, shown, ...text } = typedText(typed);
  const read = rollsFrom(text, shown);
  return either && !sameDice(read, rollsFrom(either, shown)) ? {
    ok: false,
    error: either.ask
  } : read;
}
function withApart(read, { sources, words }) {
  if (!read.ok) return read;
  if (sources.length > 0 && !read.rolls.every((roll) => acceptsRollMode(roll.formula))) return {
    ok: false,
    error: FORMULA_ERRORS.mode
  };
  const rolls = read.rolls.map((roll) => ({
    ...roll,
    sources: [...sources, ...roll.sources ?? []],
    ...words ? { label: roll.label === void 0 ? words : `${words} ${roll.label}` } : {}
  }));
  return rolls.some((roll) => (roll.label?.length ?? 0) > LIMITS.diceLabelChars) ? {
    ok: false,
    error: FORMULA_ERRORS.label
  } : {
    ...read,
    rolls
  };
}
function rollsFrom({ text, write, apart }, shown) {
  if (write !== void 0) return {
    ok: false,
    error: write
  };
  const alone = rollsIn(text, shown);
  const read = apart ? withApart(alone, apart) : alone;
  if (!read.ok) return {
    ...read,
    error: shown(read.error)
  };
  return {
    ...read,
    rolls: read.rolls.map((roll) => roll.label === void 0 ? roll : {
      ...roll,
      label: shown(roll.label)
    })
  };
}
function rollsIn(text, shown) {
  const read = splitTyped(text);
  if (!read.ok) {
    const spaced = splitRollText(text.replace(/^([^,;]*)(?=[,;])/, "$1 "));
    const several = spaced.ok && holdsMore(spaced.words, spaced.formula) ? severalRolls(spaced.formula, spaced.words) : read;
    return several === D20_FIRST || several === ONE_AT_A_TIME ? several : read;
  }
  if (holdsMore(read.words, read.formula)) {
    const several = severalRolls(read.formula, read.words);
    if (!several.ok || read.sources.length === 0) return several;
    const [sum] = several.rolls;
    return sum && acceptsRollMode(sum.formula) ? {
      ok: true,
      rolls: [{
        ...sum,
        sources: read.sources
      }]
    } : {
      ok: false,
      error: FORMULA_ERRORS.mode
    };
  }
  const left = signLeft(read.words, read.words.length, true);
  if (left >= 0) return unread(read.words.slice(left));
  if (read.words.length > LIMITS.diceLabelChars) return {
    ok: false,
    error: FORMULA_ERRORS.label
  };
  const roll = {
    formula: formatFormula(read.formula),
    sources: read.sources
  };
  const label = shown(read.words.replace(/^[,;]\s*/, ""));
  if (!label) return {
    ok: true,
    rolls: [roll]
  };
  roll.label = label;
  const test = isTest(read.formula);
  const named = shown(read.words.replace(MASKED_REMARK, " "));
  const type = test && (label.search(DICE_AMONG) >= 0 || !DAMAGE_WORD.test(label)) ? void 0 : wordsType(named);
  if (type) roll.type = type;
  const near = type || test && !DAMAGE_WORD.test(label) ? void 0 : askedType(named);
  return {
    ok: true,
    rolls: [roll],
    ...near ? { asks: meant(near) } : {}
  };
}

export { readingOf, typedRolls };
