// Regles du Nuzlocke LoL.
// Toutes les fonctions exportees sont pures : elles recoivent un etat et renvoient un nouvel etat,
// sans toucher a l'original. Le hasard passe par `rng(n)`, qui renvoie un entier dans [0, n[.

export const FATIGUE_MAX = 5;          // a 5 de fatigue, le champion perd une vie
export const FREE_CAPTURE_GAMES = 5;   // games 1 a 5 : chaque victoire donne une capture
export const WINS_PER_CAPTURE = 5;     // ensuite : une capture toutes les 5 victoires du groupe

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
    winsSinceCapture: 0, // compte uniquement les victoires a partir de la game 6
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

export function isCaptureOnWin(state) {
  const next = state.gameNumber + 1;
  return next <= FREE_CAPTURE_GAMES || state.winsSinceCapture + 1 >= WINS_PER_CAPTURE;
}

// Nombre de victoires encore necessaires (en comptant celle qui declenche la capture).
export function winsUntilCapture(state) {
  if (state.gameNumber + 1 <= FREE_CAPTURE_GAMES) return 1;
  return WINS_PER_CAPTURE - state.winsSinceCapture;
}

// Champions qu'un joueur peut capturer parmi ses kills.
// Les siens restent possibles (ils gagnent une vie), ceux des potes sont exclus sans doublons.
export function capturePool(state, playerIndex, kills) {
  return [...new Set(kills)].filter((id) => {
    if (state.dead.includes(id)) return false;
    if (state.settings.allowDuplicates) return true;
    return !state.players.some((p, i) => i !== playerIndex && p.champions.some((c) => c.id === id));
  });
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

// input = { win: boolean, players: [{ championId, kills: [championId, ...] }] } (meme ordre que state.players)
export function resolveGame(state, input, rng = randomInt) {
  if (state.phase !== 'play') throw new Error("La partie n'est pas en cours.");
  if (state.pendingCaptures?.length) throw new Error("Lance d'abord les roues de capture de la game precedente.");
  if (!input || input.players?.length !== state.players.length) throw new Error('Saisie incomplete.');

  const played = input.players.map((p) => p.championId);
  if (new Set(played).size !== played.length) throw new Error('Deux joueurs ne peuvent pas jouer le meme champion.');
  state.players.forEach((p, i) => {
    if (!p.champions.some((c) => c.id === played[i])) {
      throw new Error(`${p.name} ne possede pas ce champion.`);
    }
  });

  const s = structuredClone(state);
  const win = !!input.win;
  s.gameNumber += 1;
  const n = s.gameNumber;
  const capture = win && isCaptureOnWin(state);
  if (win) s.wins += 1; else s.losses += 1;
  if (win && n > FREE_CAPTURE_GAMES) s.winsSinceCapture = capture ? 0 : s.winsSinceCapture + 1;

  const events = [];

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

  // 2. Morts definitives (avant la capture : un champion mort cette game ne peut pas etre capture)
  buryDead(s, n, events);

  // 3. Captures (meme si le champion joue est mort de fatigue) : rien n'est tire ici.
  // Chaque joueur qui a droit a une capture recoit une roue en attente, lancee ensuite avec spinCapture.
  s.pendingCaptures = [];
  if (capture) {
    s.players.forEach((p, i) => {
      const kills = [...new Set(input.players[i].kills || [])];
      if (capturePool(s, i, kills).length) s.pendingCaptures.push({ player: i, kills });
      else events.push({ type: 'no_capture', player: p.name });
    });
  }

  // 4. Fin de partie : un joueur sans champion vivant (apres les captures, donc une fois les roues lancees)
  if (!s.pendingCaptures.length) checkEnd(s, events);

  return { state: s, events, capture };
}

// Lance la roue de capture d'un joueur. Le tirage se fait sur l'etat actuel :
// un champion deja tire par un autre joueur n'est plus dans la roue (sauf si les doublons sont autorises).
export function spinCapture(state, playerIndex, rng = randomInt) {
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
    const id = pool[rng(pool.length)];
    const owned = p.champions.find((c) => c.id === id);
    if (owned) {
      owned.lives += 1;
      events.push({ type: 'extra_life', player: p.name, champion: id, lives: owned.lives, pool });
    } else {
      p.champions.push(newChampion(id));
      events.push({ type: 'capture', player: p.name, champion: id, pool });
    }
  }

  // Une roue restante qui n'a plus aucun champion possible : pas de capture pour ce joueur.
  s.pendingCaptures = s.pendingCaptures.filter((c) => {
    if (capturePool(s, c.player, c.kills).length) return true;
    events.push({ type: 'no_capture', player: s.players[c.player].name });
    return false;
  });
  if (!s.pendingCaptures.length) checkEnd(s, events);

  // Resultats gardes par game pour l'historique.
  s.captureEvents = s.captureEvents || {};
  s.captureEvents[s.gameNumber] = [...(s.captureEvents[s.gameNumber] || []), ...events];
  return { state: s, events };
}
