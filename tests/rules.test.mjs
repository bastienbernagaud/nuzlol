import assert from 'node:assert/strict';
import * as R from '../rules.js';

const ids = Array.from({ length: 40 }, (_, i) => 'C' + i);
const first = () => 0;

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

// Game 1 : victoire, A tue un champion de B (interdit sans doublons) et un libre
let r = R.resolveGame(s, { win: true, players: [{ championId: a0, kills: [b1, 'C39'] }, { championId: b0, kills: [] }] }, first);
assert.equal(r.capture, true);
assert.equal(r.state.players[0].champions.find((c) => c.id === 'C39')?.lives, 1);
assert.ok(r.events.some((e) => e.type === 'no_capture' && e.player === 'B'));
assert.equal(r.state.players[0].champions[0].level, 2);
s = r.state;

// Recapture de son propre champion : +1 vie
r = R.resolveGame(s, { win: true, players: [{ championId: a1, kills: [a0] }, { championId: b1, kills: [] }] }, first);
assert.equal(r.state.players[0].champions.find((c) => c.id === a0).lives, 2);
s = r.state;

// Defaite : a0 passe de 2 a 1 vie, b0 meurt -> B a encore b1, la partie continue
r = R.resolveGame(s, { win: false, players: [{ championId: a0, kills: [] }, { championId: b0, kills: [] }] }, first);
assert.equal(r.state.players[0].champions.find((c) => c.id === a0).lives, 1);
assert.ok(r.state.dead.includes(b0));
assert.equal(r.state.phase, 'play');
s = r.state;

// Fatigue : C39 joue 5 fois de suite en victoire -> perd sa vie a la 5e
let t = s;
for (let k = 0; k < 5; k++) {
  t = R.resolveGame(t, { win: true, players: [{ championId: 'C39', kills: [] }, { championId: b1, kills: [] }] }, first).state;
}
assert.ok(t.dead.includes('C39'));
assert.ok(t.dead.includes(b1)); // b1 aussi joue 5 fois de suite
assert.equal(t.phase, 'over'); // B n'a plus de champion

// Compteur de victoires apres la game 5
assert.equal(t.gameNumber, 8);
assert.equal(t.winsSinceCapture, 3); // victoires aux games 6, 7, 8

// Defaite finale : dernier champion de B -> fin
r = R.resolveGame(s, { win: false, players: [{ championId: a1, kills: [] }, { championId: b1, kills: [] }] }, first);
assert.equal(r.state.phase, 'over');
assert.ok(r.events.some((e) => e.type === 'run_over' && e.player === 'B'));

// Etat d'origine non modifie
assert.equal(s.phase, 'play');

// Champion joue par deux joueurs refuse
assert.throws(() => R.resolveGame(s, { win: true, players: [{ championId: a0, kills: [] }, { championId: a0, kills: [] }] }));

console.log('OK');
