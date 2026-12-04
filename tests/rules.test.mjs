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
let sp = R.spinCapture(k.state, 0, first);
assert.equal(sp.state.players[0].champions.find((c) => c.id === 'C39')?.lives, 1);
assert.equal(sp.state.pendingCaptures.length, 0);
assert.ok(sp.state.captureEvents[1].some((e) => e.champion === 'C39'));
assert.throws(() => R.spinCapture(sp.state, 0, first)); // deja lancee
s = sp.state;

// Game 2 : recapture de son propre champion : +1 vie
r = R.resolveGame(s, { win: true, players: [{ championId: a1 }, { championId: b1 }] }, first);
s = R.spinCapture(R.setCaptureKills(r.state, [[a0], []]).state, 0, first).state;
assert.equal(s.players[0].champions.find((c) => c.id === a0).lives, 2);

// Roues dans l'ordre voulu : B tire C38 en premier, C38 disparait de la roue de A
{
  r = R.resolveGame(s, { win: true, players: [{ championId: a1 }, { championId: b1 }] }, first);
  k = R.setCaptureKills(r.state, [['C38', 'C37'], ['C38']]);
  assert.deepEqual(k.state.pendingCaptures.map((c) => c.player), [0, 1]);
  const afterB = R.spinCapture(k.state, 1, first).state;
  assert.ok(afterB.players[1].champions.some((c) => c.id === 'C38'));
  assert.deepEqual(R.capturePool(afterB, 0, afterB.pendingCaptures[0].kills), ['C37']);
  const afterA = R.spinCapture(afterB, 0, first).state;
  assert.ok(afterA.players[0].champions.some((c) => c.id === 'C37'));
  assert.equal(afterA.pendingCaptures.length, 0);

  // Si la roue de A n'avait que C38 : elle disparait, pas de capture pour A
  k = R.setCaptureKills(r.state, [['C38'], ['C38']]);
  const only = R.spinCapture(k.state, 1, first);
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

console.log('OK');
