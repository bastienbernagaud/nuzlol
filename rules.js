// Regles du Nuzlocke LoL.
// Toutes les fonctions exportees sont pures : elles recoivent un etat et renvoient un nouvel etat,
// sans toucher a l'original. Le hasard passe par `rng(n)`, qui renvoie un entier dans [0, n[.

export const FATIGUE_MAX = 5;          // a 5 de fatigue, le champion perd une vie
export const FREE_CAPTURE_GAMES = 5;   // games 1 a 5 : chaque victoire donne une capture
export const CAPTURE_EVERY = 5;        // ensuite : games 10, 15, 20... (capture si victoire)
// Autres victoires : chance de capture bonus par kill de l'equipe, selon le nombre de joueurs.
// En centiemes de pourcent : 400 = 4 %.
const BONUS_PER_KILL = { 1: 400, 2: 300, 3: 200, 4: 100, 5: 50 };

export function randomInt(n) {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % n;
}

function sample(items, k, rng) {
  const pool = [...items];
  const out = [];
  while (out.length < k && pool.length) {
    out.push(pool.splice(rng(pool.length), 1)[0]);
  }
  return out;
}

function newChampion(id) {
  return { id, lives: 1, level: 1, fatigue: 0, games: 0, wins: 0 };
}

// ---------------------------------------------------------------------------
// Creation et tirage de depart
// ---------------------------------------------------------------------------

// Champions qu'un joueur ne peut pas recevoir au tirage de depart :
// les morts, les siens, et (sans doublons) ceux des potes et ceux deja proposes aux potes.
function draftExclusions(state, playerIndex) {
  const excluded = new Set(state.dead);
  state.players.forEach((p, i) => {
    if (i === playerIndex) {
      p.champions.forEach((c) => excluded.add(c.id));
    } else if (!state.settings.allowDuplicates) {
      p.champions.forEach((c) => excluded.add(c.id));
      p.offer.forEach((id) => excluded.add(id));
    }
  });
  return excluded;
}

function drawOffer(state, playerIndex, allIds, rng) {
  const excluded = draftExclusions(state, playerIndex);
  const pool = allIds.filter((id) => !excluded.has(id));
  const offer = sample(pool, state.settings.choiceCount, rng);
  if (!offer.length) throw new Error('Plus assez de champions disponibles pour le tirage.');
  state.players[playerIndex].offer = offer;
}

export function createRun(settings, names, allIds, rng = randomInt) {
  const startCount = Number(settings.startCount);
  const choiceCount = Number(settings.choiceCount);
  if (!names.length) throw new Error('Il faut au moins un joueur.');
  if (!(startCount >= 1) || !(choiceCount >= 1)) throw new Error('Parametres de tirage invalides.');
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) {
    throw new Error('Deux joueurs ont le meme nom.');
  }
  const state = {
    schema: 1,
    settings: { startCount, choiceCount, allowDuplicates: !!settings.allowDuplicates },
    phase: 'draft', // draft -> play -> over
    gameNumber: 0,
    wins: 0,
    losses: 0,
    dead: [],            // champions morts definitivement : plus personne ne peut les avoir
    players: names.map((name) => ({ name, champions: [], graveyard: [], picksLeft: startCount, offer: [] })),
  };
  state.players.forEach((_, i) => drawOffer(state, i, allIds, rng));
  return state;
}

export function pickChampion(state, playerIndex, championId, allIds, rng = randomInt) {
  if (state.phase !== 'draft') throw new Error('Le tirage de depart est termine.');
  const s = structuredClone(state);
  const p = s.players[playerIndex];
  if (!p || !p.offer.includes(championId)) throw new Error('Ce champion ne fait pas partie du tirage.');
  p.champions.push(newChampion(championId));
  p.picksLeft -= 1;
  p.offer = [];
  if (p.picksLeft > 0) drawOffer(s, playerIndex, allIds, rng);
  if (s.players.every((q) => q.picksLeft === 0)) s.phase = 'play';
  return s;
}

// ---------------------------------------------------------------------------
// Captures
// ---------------------------------------------------------------------------

export function isCaptureGame(n) {
  return n <= FREE_CAPTURE_GAMES || n % CAPTURE_EVERY === 0;
}

// La prochaine game est-elle une game de capture (si elle est gagnee) ?
export function isCaptureOnWin(state) {
  return isCaptureGame(state.gameNumber + 1);
}

export function nextCaptureGame(state) {
  let n = state.gameNumber + 1;
  while (!isCaptureGame(n)) n += 1;
  return n;
}

// Chance de capture bonus, en centiemes de pourcent (1300 = 13 %), plafonnee a 100 %.
export function bonusPerKill(playerCount) {
  return BONUS_PER_KILL[Math.min(Math.max(playerCount, 1), 5)];
}
export function bonusChance(playerCount, kills) {
  return Math.min(10000, Math.max(0, kills) * bonusPerKill(playerCount));
}
export function formatChance(bp) {
  return `${String(bp / 100).replace('.', ',')} %`;
}

// Champions qu'un joueur peut tirer a la roue parmi ses kills.
// Ceux qu'un pote possede sont retires (sans doublons). Les siens restent (+1 vie), et les morts aussi :
// le sien revit, celui d'un pote donne un champion au hasard (voir giveChampion).
// En direct, rien n'est retire : capturer le champion d'un pote donne un champion au hasard.
export function capturePool(state, playerIndex, kills) {
  return [...new Set(kills)].filter((id) => {
    if (state.settings.allowDuplicates) return true;
    return !state.players.some((p, i) => i !== playerIndex && p.champions.some((c) => c.id === id));
  });
}

// Le joueur pi qui capture ce champion recoit-il un champion au hasard a la place ?
// Renvoie le pote concerne ({ name, dead }) ou null.
export function swapOwner(s, pi, id) {
  if (s.players[pi].champions.some((c) => c.id === id)) return null;
  if (s.players[pi].graveyard.some((g) => g.id === id)) return null;
  if (!s.settings.allowDuplicates) {
    const alive = s.players.find((q, qi) => qi !== pi && q.champions.some((c) => c.id === id));
    if (alive) return { name: alive.name, dead: false };
  }
  if (s.dead.includes(id)) {
    const grave = s.players.find((q) => q.graveyard.some((g) => g.id === id));
    return { name: grave?.name ?? '', dead: true };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Morts et fin de partie
// ---------------------------------------------------------------------------

export function buryDead(s, gameNumber, events = []) {
  for (const p of s.players) {
    for (const c of p.champions.filter((ch) => ch.lives <= 0)) {
      p.graveyard.push({ id: c.id, level: c.level, game: gameNumber });
      if (!s.dead.includes(c.id)) s.dead.push(c.id);
      events.push({ type: 'death', player: p.name, champion: c.id });
    }
    p.champions = p.champions.filter((ch) => ch.lives > 0);
  }
  return events;
}

export function checkEnd(s, events = []) {
  const out = s.players.find((p) => p.champions.length === 0);
  if (out && s.phase === 'play') {
    s.phase = 'over';
    events.push({ type: 'run_over', player: out.name });
  }
  return events;
}

// ---------------------------------------------------------------------------
// Resolution d'une game
// ---------------------------------------------------------------------------

// Donne au joueur pi le champion capture :
// - il l'a deja : +1 vie ;
// - c'etait le sien et il est mort : il revit (1 vie, son niveau d'avant) ;
// - il est a un pote (sans doublons) ou mort chez un pote : le joueur recoit a la place
//   un champion au hasard (allIds), que personne n'a et qui n'est pas mort ;
// - sinon : nouveau champion.
function giveChampion(s, pi, id, allIds, rng, extra = {}) {
  const p = s.players[pi];
  const owned = p.champions.find((c) => c.id === id);
  if (owned) {
    owned.lives += 1;
    return { type: 'extra_life', player: p.name, champion: id, lives: owned.lives, ...extra };
  }
  const grave = p.graveyard.findIndex((g) => g.id === id);
  if (grave >= 0) {
    const [g] = p.graveyard.splice(grave, 1);
    p.champions.push({ ...newChampion(id), level: g.level });
    if (!s.players.some((q) => q.graveyard.some((x) => x.id === id))) s.dead = s.dead.filter((d) => d !== id);
    return { type: 'revive', player: p.name, champion: id, level: g.level, ...extra };
  }
  const from = swapOwner(s, pi, id);
  if (from) {
    const choices = (allIds || []).filter((c) => !s.dead.includes(c) && !s.players.some((q, qi) =>
      (qi === pi || !s.settings.allowDuplicates) && q.champions.some((x) => x.id === c)));
    const event = { type: 'swap', player: p.name, champion: id, from: from.name, dead: from.dead, ...extra };
    if (!choices.length) return { ...event, gift: null };
    const gift = choices[rng(choices.length)];
    p.champions.push(newChampion(gift));
    return { ...event, gift };
  }
  p.champions.push(newChampion(id));
  return { type: 'capture', player: p.name, champion: id, ...extra };
}

function checkReady(state) {
  if (state.phase !== 'play') throw new Error("La partie n'est pas en cours.");
  if (state.awaitingKills || state.pendingCaptures?.length) {
    throw new Error("Termine d'abord les captures de la game precedente.");
  }
}

function checkPlayed(state, played) {
  if (played?.length !== state.players.length) throw new Error('Saisie incomplete.');
  if (new Set(played).size !== played.length) throw new Error('Deux joueurs ne peuvent pas jouer le meme champion.');
  state.players.forEach((p, i) => {
    if (!p.champions.some((c) => c.id === played[i])) {
      throw new Error(`${p.name} ne possede pas ce champion.`);
    }
  });
}

// input = { win, players: [{ championId, killCount }], liveCaptures: [{ player, champion }] }
// (players dans le meme ordre que state.players)
// killCount (nombre de kills du joueur) sert a la chance de capture bonus.
// liveCaptures : champions captures en direct pendant la game (voir recordKill).
// allIds : tous les champions du jeu (pour le champion au hasard quand on capture le champion mort d'un pote).
export function resolveGame(state, input, rng = randomInt, allIds = []) {
  checkReady(state);
  if (state.live) throw new Error('Une game est en cours : termine-la avec Victoire ou Defaite.');
  if (!input) throw new Error('Saisie incomplete.');
  const played = (input.players || []).map((p) => p.championId);
  checkPlayed(state, played);

  const s = structuredClone(state);
  const win = !!input.win;
  s.gameNumber += 1;
  const n = s.gameNumber;
  const scheduled = win && isCaptureOnWin(state);
  if (win) s.wins += 1; else s.losses += 1;

  const events = [];

  // Victoire hors game de capture : tirage de la capture bonus selon les kills de l'equipe.
  let capture = scheduled;
  if (win && !scheduled) {
    const kills = input.players.reduce((t, p) => t + Math.max(0, Math.floor(Number(p.killCount) || 0)), 0);
    const chance = bonusChance(s.players.length, kills);
    if (chance > 0) {
      capture = rng(10000) < chance;
      events.push({ type: 'bonus_roll', kills, chance, success: capture });
    }
  }

  // 1. Niveaux, vies et fatigue
  s.players.forEach((p, i) => {
    for (const c of p.champions) {
      if (c.id !== played[i]) {
        c.fatigue = Math.max(0, c.fatigue - 1);
        continue;
      }
      c.games += 1;
      c.fatigue += 1;
      if (win) {
        c.wins += 1;
        c.level += 1;
        events.push({ type: 'level_up', player: p.name, champion: c.id, level: c.level });
      } else {
        c.lives -= 1;
        events.push({ type: 'life_lost', player: p.name, champion: c.id, cause: 'defeat' });
      }
      if (c.fatigue >= FATIGUE_MAX) {
        c.lives -= 1;
        c.fatigue = 0;
        events.push({ type: 'life_lost', player: p.name, champion: c.id, cause: 'fatigue' });
      }
    }
  });

  // 2. Morts definitives (avant les captures : un champion mort peut etre recapture, voir giveChampion)
  buryDead(s, n, events);

  // 3a. Captures en direct : gardees en cas de victoire, une chance sur deux en cas de defaite.
  for (const lc of input.liveCaptures || []) {
    const p = s.players[lc.player];
    if (win || rng(2) === 0) {
      events.push(giveChampion(s, lc.player, lc.champion, allIds, rng, { live: true }));
    } else {
      events.push({ type: 'live_lost', player: p.name, champion: lc.champion, cause: 'defeat' });
    }
  }

  // 3b. Captures de fin de game (meme si le champion joue est mort de fatigue) : rien n'est tire ici.
  // Etape suivante : saisir l'equipe adverse (setCaptureKills), puis lancer les roues (spinCapture).
  s.pendingCaptures = [];
  s.awaitingKills = capture;

  // 4. Fin de partie : un joueur sans champion vivant (apres les captures, donc une fois les roues lancees)
  if (!capture) checkEnd(s, events);

  return { state: s, events, capture };
}

function logCaptureEvents(s, events) {
  s.captureEvents = s.captureEvents || {};
  s.captureEvents[s.gameNumber] = [...(s.captureEvents[s.gameNumber] || []), ...events];
}

// Apres une game de capture : kills[i] = champions adverses tues par le joueur i.
// Prepare une roue par joueur qui a au moins un champion capturable.
export function setCaptureKills(state, kills) {
  if (!state.awaitingKills) throw new Error("Pas de capture en attente.");
  if (kills?.length !== state.players.length) throw new Error('Saisie incomplete.');
  const s = structuredClone(state);
  const events = [];
  s.awaitingKills = false;
  s.pendingCaptures = [];
  s.players.forEach((p, i) => {
    const k = [...new Set(kills[i] || [])];
    if (capturePool(s, i, k).length) s.pendingCaptures.push({ player: i, kills: k });
    else events.push({ type: 'no_capture', player: p.name });
  });
  if (!s.pendingCaptures.length) checkEnd(s, events);
  logCaptureEvents(s, events);
  return { state: s, events };
}

// Lance la roue de capture d'un joueur. Le tirage se fait sur l'etat actuel :
// un champion deja tire par un autre joueur n'est plus dans la roue (sauf si les doublons sont autorises).
export function spinCapture(state, playerIndex, allIds, rng = randomInt) {
  const entry = (state.pendingCaptures || []).find((c) => c.player === playerIndex);
  if (!entry) throw new Error('Pas de roue de capture en attente pour ce joueur.');
  const s = structuredClone(state);
  const p = s.players[playerIndex];
  const events = [];
  const pool = capturePool(s, playerIndex, entry.kills);
  s.pendingCaptures = s.pendingCaptures.filter((c) => c.player !== playerIndex);

  if (!pool.length) {
    events.push({ type: 'no_capture', player: p.name });
  } else {
    events.push(giveChampion(s, playerIndex, pool[rng(pool.length)], allIds, rng, { pool }));
  }

  // Une roue restante qui n'a plus aucun champion possible : pas de capture pour ce joueur.
  s.pendingCaptures = s.pendingCaptures.filter((c) => {
    if (capturePool(s, c.player, c.kills).length) return true;
    events.push({ type: 'no_capture', player: s.players[c.player].name });
    return false;
  });
  if (!s.pendingCaptures.length) checkEnd(s, events);
  logCaptureEvents(s, events);
  return { state: s, events };
}

// ---------------------------------------------------------------------------
// Game en direct : on note chaque kill pendant la game.
// Chaque kill donne une chance de capturer le champion tue : 2 % au premier kill,
// +1 % a chaque kill suivant du meme joueur sur le meme champion (remis a zero a chaque game).
// ---------------------------------------------------------------------------

export const LIVE_BASE_CHANCE = 200; // en centiemes de pourcent : 2 %
export const LIVE_STEP = 100;        // +1 %

export function startGame(state, played, enemies) {
  checkReady(state);
  if (state.live) throw new Error('Une game est deja en cours.');
  checkPlayed(state, played);
  const foes = [...new Set((enemies || []).filter(Boolean))];
  if (!foes.length) throw new Error('Indique au moins un champion adverse.');
  if (foes.length > 5) throw new Error("Il y a 5 champions maximum dans l'equipe adverse.");
  const s = structuredClone(state);
  s.live = { played: [...played], enemies: foes, kills: [] };
  return s;
}

// Situation d'un champion adverse pour un joueur pendant la game :
// kills deja faits dessus, chance du prochain kill, deja capture par lui dans cette game,
// et swap : le pote a qui il appartient (capture = champion au hasard), ou null.
export function liveTarget(state, playerIndex, championId) {
  const live = state.live;
  const kills = live.kills.filter((k) => k.player === playerIndex && k.champion === championId).length;
  const capturedBy = live.kills.filter((k) => k.success && k.champion === championId).map((k) => k.player);
  const reason = capturedBy.includes(playerIndex) ? 'captured' : null;
  const chance = reason ? 0 : Math.min(10000, LIVE_BASE_CHANCE + LIVE_STEP * kills);
  let swap = swapOwner(state, playerIndex, championId);
  // Capture en direct par un pote dans cette game : il l'aura a la fin, donc champion au hasard aussi.
  const other = capturedBy.find((pi) => pi !== playerIndex);
  if (!swap && other !== undefined && !state.settings.allowDuplicates) {
    swap = { name: state.players[other].name, dead: false };
  }
  return { kills, chance, reason, swap };
}

export function recordKill(state, playerIndex, championId, rng = randomInt) {
  if (!state.live) throw new Error('Aucune game en cours.');
  if (!state.players[playerIndex]) throw new Error('Joueur inconnu.');
  if (!state.live.enemies.includes(championId)) throw new Error("Ce champion n'est pas dans l'equipe adverse.");
  const { chance } = liveTarget(state, playerIndex, championId);
  const kill = { player: playerIndex, champion: championId, chance, success: chance > 0 && rng(10000) < chance };
  const s = structuredClone(state);
  s.live.kills.push(kill);
  return { state: s, kill };
}

export function undoKill(state) {
  if (!state.live?.kills.length) throw new Error('Aucun kill a annuler.');
  const s = structuredClone(state);
  s.live.kills.pop();
  return s;
}

export function cancelGame(state) {
  if (!state.live) throw new Error('Aucune game en cours.');
  const s = structuredClone(state);
  delete s.live;
  return s;
}

// Fin de la game en direct. Les kills notes donnent le nombre de kills (capture bonus)
// et qui a tue qui (roues des games de capture).
export function endGame(state, win, allIds, rng = randomInt) {
  const live = state.live;
  if (!live) throw new Error('Aucune game en cours.');
  const input = {
    win: !!win,
    players: live.played.map((championId, i) => {
      const mine = live.kills.filter((k) => k.player === i);
      return { championId, killCount: mine.length, kills: [...new Set(mine.map((k) => k.champion))] };
    }),
    liveCaptures: live.kills.filter((k) => k.success).map((k) => ({ player: k.player, champion: k.champion })),
  };
  const base = { ...state };
  delete base.live;
  const res = resolveGame(base, input, rng, allIds);
  const s = res.state.awaitingKills ? setCaptureKills(res.state, input.players.map((p) => p.kills)).state : res.state;
  return { state: s, events: res.events, capture: res.capture, input };
}
