import assert from 'node:assert/strict';
import * as R from '../rules.js';

const ids = Array.from({ length: 40 }, (_, i) => 'C' + i);
const first = () => 0;

// Joue une game ; si c'est une capture, saisit "personne n'a tue personne".
function play(state, input, rng = first) {
  const r = R.resolveGame(state, input, rng);
  return r.state.awaitingKills ? R.setCaptureKills(r.state, r.state.players.map(() => [])).state : r.state;
}

// Creation sans doublons : offres disjointes
let s = R.createRun({ startCount: 2, choiceCount: 3, allowDuplicates: false }, ['A', 'B'], ids, first);
assert.equal(s.players[0].offer.length, 3);
assert.equal(new Set([...s.players[0].offer, ...s.players[1].offer]).size, 6);

// Tirage complet
for (let k = 0; k < 2; k++) for (let i = 0; i < 2; i++) s = R.pickChampion(s, i, s.players[i].offer[0], ids, first);
assert.equal(s.phase, 'play');
assert.equal(s.players[0].champions.length, 2);

const a0 = s.players[0].champions[0].id, a1 = s.players[0].champions[1].id;
const b0 = s.players[1].champions[0].id, b1 = s.players[1].champions[1].id;

// Game 1 : victoire = capture. Rien n'est tire a la validation : on attend l'equipe adverse.
let r = R.resolveGame(s, { win: true, players: [{ championId: a0 }, { championId: b0 }] }, first);
assert.equal(r.capture, true);
assert.equal(r.state.awaitingKills, true);
assert.equal(r.state.players[0].champions[0].level, 2);
// Pas de nouvelle game tant que les captures ne sont pas finies
assert.throws(() => R.resolveGame(r.state, { win: false, players: [{ championId: a0 }, { championId: b0 }] }));
// A tue un champion de B (interdit sans doublons) et un libre ; B ne tue personne
let k = R.setCaptureKills(r.state, [[b1, 'C39'], []]);
assert.deepEqual(k.state.pendingCaptures.map((c) => c.player), [0]);
assert.ok(k.events.some((e) => e.type === 'no_capture' && e.player === 'B'));
assert.equal(k.state.players[0].champions.some((c) => c.id === 'C39'), false);
let sp = R.spinCapture(k.state, 0, ids, first);
assert.equal(sp.state.players[0].champions.find((c) => c.id === 'C39')?.lives, 1);
assert.equal(sp.state.pendingCaptures.length, 0);
assert.ok(sp.state.captureEvents[1].some((e) => e.champion === 'C39'));
assert.throws(() => R.spinCapture(sp.state, 0, ids, first)); // deja lancee
s = sp.state;

// Game 2 : recapture de son propre champion : +1 vie
r = R.resolveGame(s, { win: true, players: [{ championId: a1 }, { championId: b1 }] }, first);
s = R.spinCapture(R.setCaptureKills(r.state, [[a0], []]).state, 0, ids, first).state;
assert.equal(s.players[0].champions.find((c) => c.id === a0).lives, 2);

// Roues dans l'ordre voulu : B tire C38 en premier, C38 disparait de la roue de A
{
  r = R.resolveGame(s, { win: true, players: [{ championId: a1 }, { championId: b1 }] }, first);
  k = R.setCaptureKills(r.state, [['C38', 'C37'], ['C38']]);
  assert.deepEqual(k.state.pendingCaptures.map((c) => c.player), [0, 1]);
  const afterB = R.spinCapture(k.state, 1, ids, first).state;
  assert.ok(afterB.players[1].champions.some((c) => c.id === 'C38'));
  assert.deepEqual(R.capturePool(afterB, 0, afterB.pendingCaptures[0].kills), ['C37']);
  const afterA = R.spinCapture(afterB, 0, ids, first).state;
  assert.ok(afterA.players[0].champions.some((c) => c.id === 'C37'));
  assert.equal(afterA.pendingCaptures.length, 0);

  // Si la roue de A n'avait que C38 : elle disparait, pas de capture pour A
  k = R.setCaptureKills(r.state, [['C38'], ['C38']]);
  const only = R.spinCapture(k.state, 1, ids, first);
  assert.equal(only.state.pendingCaptures.length, 0);
  assert.ok(only.events.some((e) => e.type === 'no_capture' && e.player === 'A'));
}

// Game 3 : defaite : a0 passe de 2 a 1 vie, b0 meurt -> B a encore b1, la partie continue
r = R.resolveGame(s, { win: false, players: [{ championId: a0 }, { championId: b0 }] }, first);
assert.equal(r.capture, false);
assert.equal(r.state.players[0].champions.find((c) => c.id === a0).lives, 1);
assert.ok(r.state.dead.includes(b0));
assert.equal(r.state.phase, 'play');
s = r.state;

// Fatigue : C39 joue 5 fois de suite en victoire (games 4 a 8) -> perd sa vie a la 5e
let t = s;
for (let g = 0; g < 5; g++) t = play(t, { win: true, players: [{ championId: 'C39' }, { championId: b1 }] });
assert.ok(t.dead.includes('C39'));
assert.ok(t.dead.includes(b1)); // b1 aussi joue 5 fois de suite
assert.equal(t.phase, 'over'); // B n'a plus de champion
assert.equal(t.gameNumber, 8);

// Games de capture : 1 a 5, puis 10, 15, 20...
assert.deepEqual([1, 5, 6, 9, 10, 11, 15, 20].map(R.isCaptureGame), [true, true, false, false, true, false, true, true]);
assert.equal(R.nextCaptureGame({ gameNumber: 6 }), 10);
assert.equal(R.nextCaptureGame({ gameNumber: 9 }), 10);
assert.equal(R.nextCaptureGame({ gameNumber: 10 }), 15);

// Chance bonus par kill selon le nombre de joueurs
assert.deepEqual([1, 2, 3, 4, 5].map((n) => R.bonusPerKill(n)), [400, 300, 200, 100, 50]);
assert.equal(R.bonusChance(2, 13), 3900); // 2 joueurs, 5 + 8 kills = 13 x 3 % = 39 %
assert.equal(R.bonusChance(1, 40), 10000); // plafonne a 100 %
assert.equal(R.formatChance(R.bonusChance(5, 3)), '1,5 %');

// Capture bonus a la game 6 : 39 % -> un tirage sous 3900 reussit, 3900 echoue
{
  const g5 = { ...structuredClone(s), gameNumber: 5 };
  const input = { win: true, players: [{ championId: a1, killCount: 5 }, { championId: b1, killCount: 8 }] };
  const yes = R.resolveGame(g5, input, () => 3899);
  assert.equal(yes.capture, true);
  assert.equal(yes.state.awaitingKills, true);
  assert.ok(yes.events.some((e) => e.type === 'bonus_roll' && e.success && e.chance === 3900 && e.kills === 13));
  const no = R.resolveGame(g5, input, () => 3900);
  assert.equal(no.capture, false);
  assert.equal(no.state.awaitingKills, false);
  assert.ok(no.events.some((e) => e.type === 'bonus_roll' && !e.success));

  // Defaite : jamais de capture, pas de tirage bonus
  const loss = R.resolveGame(g5, { ...input, win: false }, first);
  assert.equal(loss.capture, false);
  assert.ok(!loss.events.some((e) => e.type === 'bonus_roll'));

  // Game 10 gagnee : capture prevue, sans tirage bonus
  const g9 = { ...structuredClone(s), gameNumber: 9 };
  const ten = R.resolveGame(g9, input, () => 9999);
  assert.equal(ten.capture, true);
  assert.ok(!ten.events.some((e) => e.type === 'bonus_roll'));
  // Game 10 perdue : pas de capture
  assert.equal(R.resolveGame(g9, { ...input, win: false }, first).capture, false);
}

// Defaite finale : dernier champion de B -> fin
r = R.resolveGame(s, { win: false, players: [{ championId: a1 }, { championId: b1 }] }, first);
assert.equal(r.state.phase, 'over');
assert.ok(r.events.some((e) => e.type === 'run_over' && e.player === 'B'));

// Etat d'origine non modifie
assert.equal(s.phase, 'play');

// Champion joue par deux joueurs refuse
assert.throws(() => R.resolveGame(s, { win: true, players: [{ championId: a0 }, { championId: a0 }] }));

// ---------------------------------------------------------------------------
// Game en direct : captures sur kill
// ---------------------------------------------------------------------------
{
  const never = () => 9999, always = () => 0;
  const g6 = { ...structuredClone(s), gameNumber: 6 }; // game 7 : ni capture prevue, ni roue
  assert.throws(() => R.startGame(g6, [a1, b1], []));            // equipe adverse obligatoire
  assert.throws(() => R.startGame(g6, [a1, a1], ['C30']));       // meme champion
  let L = R.startGame(g6, [a1, b1], ['C30', 'C31', b1]);
  assert.throws(() => R.resolveGame(L, { win: true, players: [{ championId: a1 }, { championId: b1 }] }));

  // 2 %, puis 3 %, 4 %... par joueur et par champion
  assert.equal(R.liveTarget(L, 0, 'C30').chance, 200);
  L = R.recordKill(L, 0, 'C30', never).state;
  L = R.recordKill(L, 0, 'C30', never).state;
  assert.equal(R.liveTarget(L, 0, 'C30').chance, 400);
  assert.equal(R.liveTarget(L, 1, 'C30').chance, 200); // compteur propre a chaque joueur
  assert.deepEqual(L.live.kills.map((k) => k.chance), [200, 300]);
  // Le tirage : sous la chance = capture
  let k1 = R.recordKill(L, 0, 'C30', () => 399);
  assert.equal(k1.kill.success, true);
  assert.equal(R.recordKill(L, 0, 'C30', () => 400).kill.success, false);
  L = k1.state;
  // Deja capture par A : plus de chance pour A. B peut encore le capturer, mais recevra un champion au hasard
  assert.equal(R.liveTarget(L, 0, 'C30').reason, 'captured');
  assert.equal(R.liveTarget(L, 1, 'C30').reason, null);
  assert.equal(R.liveTarget(L, 1, 'C30').swap.name, 'A');
  // Champion d'un pote (b1 est a B) : capturable en direct, donne un champion au hasard
  assert.equal(R.liveTarget(L, 0, b1).chance, 200);
  assert.deepEqual(R.liveTarget(L, 0, b1).swap, { name: 'B', dead: false });
  // Annuler le dernier kill
  assert.equal(R.undoKill(L).live.kills.length, 2);
  // Captures illimitees : A peut encore capturer C31
  L = R.recordKill(L, 0, 'C31', always).state;
  assert.equal(L.live.kills.filter((k) => k.success).length, 2);

  // Victoire : captures gardees, kills comptes pour la capture bonus (4 kills x 3 % = 12 %, tirage 9999 -> rate)
  let end = R.endGame(L, true, ids, never);
  assert.equal(end.state.live, undefined);
  assert.ok(end.state.players[0].champions.some((c) => c.id === 'C30'));
  assert.ok(end.state.players[0].champions.some((c) => c.id === 'C31'));
  assert.ok(end.events.some((e) => e.type === 'bonus_roll' && e.kills === 4 && e.chance === 1200));
  assert.deepEqual(end.input.players[0].kills, ['C30', 'C31']);

  // Defaite : une chance sur deux pour chaque capture (rng(2) === 0 -> gardee)
  end = R.endGame(L, false, ids, always);
  assert.ok(end.state.players[0].champions.some((c) => c.id === 'C30'));
  end = R.endGame(L, false, ids, () => 1);
  assert.ok(!end.state.players[0].champions.some((c) => c.id === 'C30'));
  assert.ok(end.events.some((e) => e.type === 'live_lost' && e.champion === 'C30'));

  // Game de capture prevue (game 10) : les kills notes remplissent directement les roues
  const g9 = { ...structuredClone(s), gameNumber: 9 };
  let W = R.startGame(g9, [a1, b1], ['C30', 'C31']);
  W = R.recordKill(W, 0, 'C30', never).state;
  W = R.recordKill(W, 1, 'C31', never).state;
  end = R.endGame(W, true, ids, never);
  assert.equal(end.state.awaitingKills, false);
  assert.deepEqual(end.state.pendingCaptures.map((c) => [c.player, c.kills]), [[0, ['C30']], [1, ['C31']]]);

  // Annuler la game en cours
  assert.equal(R.cancelGame(W).live, undefined);
}

// ---------------------------------------------------------------------------
// Capture d'un champion mort
// ---------------------------------------------------------------------------
{
  // Etat ou b0 (champion de B) est mort a la game 3. On donne a A un champion mort a lui : a1 meurt.
  const D = structuredClone(s);
  const A = D.players[0];
  const c = A.champions.find((x) => x.id === a1);
  c.lives = 0; c.level = 4;
  R.buryDead(D, D.gameNumber);
  assert.ok(D.dead.includes(a1) && D.dead.includes(b0));
  D.gameNumber = 6; // game 7 : pas de capture prevue

  // Les champions morts sont capturables en direct
  let L = R.startGame(D, [a0, b1], [a1, b0]);
  assert.equal(R.liveTarget(L, 0, a1).reason, null);
  assert.equal(R.liveTarget(L, 0, b0).reason, null);
  L = R.recordKill(L, 0, a1, () => 0).state; // A recapture son a1 mort
  L = R.recordKill(L, 0, b0, () => 0).state; // A capture b0, mort chez B
  const end = R.endGame(L, true, ids, () => 0);
  const A2 = end.state.players[0];
  // a1 revit avec son niveau, et quitte le cimetiere
  const back = A2.champions.find((x) => x.id === a1);
  assert.equal(back.lives, 1);
  assert.equal(back.level, 4);
  assert.ok(!A2.graveyard.some((g) => g.id === a1));
  assert.ok(!end.state.dead.includes(a1));
  assert.ok(end.events.some((e) => e.type === 'revive' && e.champion === a1));
  // b0 reste mort, A recoit un champion au hasard (ni mort, ni deja pris)
  const swap = end.events.find((e) => e.type === 'swap');
  assert.equal(swap.champion, b0);
  assert.equal(swap.from, 'B');
  assert.ok(swap.gift && !end.state.dead.includes(swap.gift));
  assert.ok(A2.champions.some((x) => x.id === swap.gift));
  assert.ok(!A2.champions.some((x) => x.id === b0));
  assert.ok(end.state.dead.includes(b0));
  const owned = new Set(D.players.flatMap((p) => p.champions.map((x) => x.id)));
  assert.ok(!owned.has(swap.gift));

  // Meme chose avec la roue d'une game de capture
  const W = { ...structuredClone(D), gameNumber: 9 };
  let G = R.startGame(W, [a0, b1], [a1, b0]);
  G = R.recordKill(G, 0, a1, () => 9999).state; // kill sans capture en direct
  const e10 = R.endGame(G, true, ids, () => 9999);
  assert.deepEqual(e10.state.pendingCaptures[0].kills, [a1]);
  const spun = R.spinCapture(e10.state, 0, ids, () => 0);
  assert.ok(spun.events.some((e) => e.type === 'revive' && e.champion === a1));
}

// ---------------------------------------------------------------------------
// En direct : capturer le champion d'un pote donne un champion au hasard
// ---------------------------------------------------------------------------
{
  const g6 = { ...structuredClone(s), gameNumber: 6 };
  let L = R.startGame(g6, [a1, b1], [b1, 'C30']);
  L = R.recordKill(L, 0, b1, () => 0).state;     // A capture b1, qui est a B
  L = R.recordKill(L, 1, 'C30', () => 0).state;  // B capture C30
  L = R.recordKill(L, 0, 'C30', () => 0).state;  // A capture aussi C30 : B l'aura en premier
  const end = R.endGame(L, true, ids, (n) => (n === 10000 ? 9999 : 0));
  const A = end.state.players[0], B = end.state.players[1];
  const swaps = end.events.filter((e) => e.type === 'swap');
  assert.deepEqual(swaps.map((e) => [e.champion, e.from, e.dead]), [[b1, 'B', false], ['C30', 'B', false]]);
  assert.ok(B.champions.some((c) => c.id === b1));
  assert.ok(B.champions.some((c) => c.id === 'C30'));
  assert.ok(!A.champions.some((c) => c.id === b1 || c.id === 'C30'));
  for (const e of swaps) {
    assert.ok(A.champions.some((c) => c.id === e.gift));
    assert.ok(!B.champions.some((c) => c.id === e.gift));
  }
  assert.notEqual(swaps[0].gift, swaps[1].gift);
}

console.log('OK');
