import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import * as R from './rules.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = document.getElementById('app');
const ctx = {
  user: null,
  isAdmin: false,
  champs: null,      // donnees Data Dragon
  run: null,         // partie affichee
  lastSummary: null, // resultat de la derniere game saisie
  editMode: false,
};

// ===========================================================================
// Utilitaires
// ===========================================================================

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function champName(id) { return ctx.champs.byId[id]?.name ?? id; }
function champImg(id) {
  const c = ctx.champs.byId[id];
  return c ? `${ctx.champs.base}/img/champion/${c.image}` : '';
}
function champIdFromName(name) { return ctx.champs.byName[norm(name)] ?? null; }

function friendlyError(e) {
  const msg = e?.message || String(e);
  if (msg.includes('conflict')) return "La partie a ete modifiee par quelqu'un d'autre entre-temps. La page a ete rechargee, refais ta saisie.";
  if (msg.includes('no_game')) return 'Aucune game a annuler.';
  return msg;
}

async function guarded(fn) {
  try {
    await fn();
  } catch (e) {
    alert(friendlyError(e));
    if (ctx.run) await renderRun(ctx.run.id);
  }
}

// ===========================================================================
// Champions (Data Dragon)
// ===========================================================================

async function loadChampions() {
  const versions = await (await fetch('https://ddragon.leagueoflegends.com/api/versions.json')).json();
  const base = `https://ddragon.leagueoflegends.com/cdn/${versions[0]}`;
  const data = (await (await fetch(`${base}/data/fr_FR/champion.json`)).json()).data;
  const list = Object.values(data)
    .map((c) => ({ id: c.id, name: c.name, image: c.image.full }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  ctx.champs = {
    base,
    list,
    ids: list.map((c) => c.id),
    byId: Object.fromEntries(list.map((c) => [c.id, c])),
    byName: Object.fromEntries(list.flatMap((c) => [[norm(c.name), c.id], [norm(c.id), c.id]])),
  };
  $('#champ-list').innerHTML = list.map((c) => `<option value="${esc(c.name)}">`).join('');
}

// ===========================================================================
// Connexion et navigation
// ===========================================================================

async function setUser(user) {
  ctx.user = user;
  ctx.isAdmin = false;
  if (user) {
    const { data } = await sb.rpc('is_admin');
    ctx.isAdmin = !!data;
  }
  const box = $('#userbox');
  box.innerHTML = user
    ? `<span>${esc(user.email)}${ctx.isAdmin ? ' (admin)' : ''}</span><button class="ghost small" id="logout">Deconnexion</button>`
    : '';
  if (user) {
    $('#logout').onclick = async () => {
      await sb.auth.signOut();
      await setUser(null);
      route();
    };
  }
}

async function route() {
  if (!ctx.user) return renderLogin();
  const hash = location.hash || '#/';
  const m = hash.match(/^#\/run\/([0-9a-f-]+)$/);
  try {
    if (hash === '#/new') return renderNew();
    if (m) return await renderRun(m[1]);
    ctx.run = null;
    return await renderList();
  } catch (e) {
    app.innerHTML = `<section class="card"><p class="error">${esc(friendlyError(e))}</p><a href="#/">Retour</a></section>`;
  }
}

function renderLogin() {
  app.innerHTML = `
    <section class="card narrow">
      <h2>Connexion</h2>
      <form id="login">
        <label>Email<input name="email" type="email" required autocomplete="username"></label>
        <label>Mot de passe<input name="password" type="password" required autocomplete="current-password"></label>
        <button>Se connecter</button>
        <p class="error" id="login-err"></p>
      </form>
    </section>`;
  $('#login').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const { data, error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
    if (error) {
      const msg = error.message || '';
      $('#login-err').textContent = msg.includes('Invalid login credentials') ? 'Email ou mot de passe incorrect.'
        : msg.includes('Email not confirmed') ? "Compte non confirme : dans Supabase, recree-le en cochant 'Auto Confirm User'."
        : `Erreur de connexion : ${msg}`;
      return;
    }
    await setUser(data.user);
    route();
  };
}

// ===========================================================================
// Liste des parties
// ===========================================================================

const PHASES = { draft: 'Tirage', play: 'En cours', over: 'Terminee' };

async function renderList() {
  const { data, error } = await sb.from('runs').select('id,name,created_at,state').order('created_at', { ascending: false });
  if (error) throw error;
  app.innerHTML = `
    <section class="card">
      <div class="row between"><h2>Parties</h2><a href="#/new"><button>Nouvelle partie</button></a></div>
      <div class="run-list">
        ${data.length ? '' : '<p class="muted">Aucune partie pour le moment.</p>'}
        ${data.map((r) => `
          <div class="run-item">
            <a href="#/run/${r.id}">
              <span><b>${esc(r.name)}</b>
                <span class="muted"> - ${r.state.players.map((p) => esc(p.name)).join(', ')}</span></span>
              <span class="row">
                <span class="muted">Game ${r.state.gameNumber}</span>
                <span class="badge ${r.state.phase}">${PHASES[r.state.phase]}</span>
              </span>
            </a>
            ${ctx.isAdmin ? `<button class="danger small" data-del="${r.id}" data-name="${esc(r.name)}">Supprimer</button>` : ''}
          </div>`).join('')}
      </div>
    </section>`;

  $$('[data-del]').forEach((b) => {
    b.onclick = () => guarded(async () => {
      if (!confirm(`Supprimer definitivement la partie "${b.dataset.name}" ?`)) return;
      const { data: del, error: err } = await sb.from('runs').delete().eq('id', b.dataset.del).select('id');
      if (err) throw err;
      if (!del.length) throw new Error('Suppression refusee (reservee a l\'admin).');
      renderList();
    });
  });
}

// ===========================================================================
// Creation d'une partie
// ===========================================================================

function renderNew() {
  app.innerHTML = `
    <section class="card" style="max-width:560px">
      <h2>Nouvelle partie</h2>
      <form id="new-run">
        <label>Nom de la partie<input name="runName" required maxlength="60" placeholder="NuzLoL #1"></label>
        <label>Nombre de joueurs
          <select name="count">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 5 ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </label>
        <div id="names"></div>
        <div class="row">
          <label>Champions au depart<input name="startCount" type="number" min="1" max="10" value="3" required></label>
          <label>Choix par tirage<input name="choiceCount" type="number" min="1" max="10" value="3" required></label>
        </div>
        <label class="inline"><input type="checkbox" name="dup"> Deux joueurs peuvent avoir le meme champion</label>
        <div class="row"><button>Creer la partie</button><a href="#/">Annuler</a></div>
        <p class="error" id="new-err"></p>
      </form>
    </section>`;

  const form = $('#new-run');
  const drawNames = () => {
    const n = Number(form.count.value);
    const previous = $$('[name="player"]', form).map((i) => i.value);
    $('#names').innerHTML = Array.from({ length: n }, (_, i) =>
      `<label>Joueur ${i + 1}<input name="player" required maxlength="24" value="${esc(previous[i] ?? '')}"></label>`).join('');
  };
  form.count.onchange = drawNames;
  drawNames();

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const names = $$('[name="player"]', form).map((i) => i.value.trim());
    try {
      const state = R.createRun(
        { startCount: form.startCount.value, choiceCount: form.choiceCount.value, allowDuplicates: form.dup.checked },
        names,
        ctx.champs.ids,
      );
      const { data, error } = await sb.from('runs').insert({ name: form.runName.value.trim(), state }).select('id').single();
      if (error) throw error;
      location.hash = `#/run/${data.id}`;
    } catch (e) {
      $('#new-err').textContent = friendlyError(e);
    }
  };
}

// ===========================================================================
// Page d'une partie
// ===========================================================================

async function saveState(newState) {
  const { data, error } = await sb.from('runs')
    .update({ state: newState, version: ctx.run.version + 1 })
    .eq('id', ctx.run.id)
    .eq('version', ctx.run.version)
    .select('version');
  if (error) throw error;
  if (!data.length) throw new Error('conflict');
}

async function renderRun(id) {
  const [{ data: run, error }, { data: games, error: gErr }] = await Promise.all([
    sb.from('runs').select('*').eq('id', id).single(),
    sb.from('games').select('id,number,created_at,payload').eq('run_id', id).order('number', { ascending: false }),
  ]);
  if (error) throw error;
  if (gErr) throw gErr;
  if (ctx.run?.id !== id) { ctx.lastSummary = null; ctx.editMode = false; }
  ctx.run = run;
  const s = run.state;
  const pending = !!s.pendingCaptures?.length || !!s.awaitingKills;

  app.innerHTML = `
    <div class="row between" style="margin-bottom:12px">
      <h2>${esc(run.name)} <span class="badge ${s.phase}">${PHASES[s.phase]}</span></h2>
      <div class="row">
        ${ctx.isAdmin && s.phase !== 'draft' ? `<button class="ghost" id="toggle-edit">${ctx.editMode ? 'Quitter la correction' : 'Corriger (admin)'}</button>` : ''}
        <button class="ghost" id="refresh">Actualiser</button>
      </div>
    </div>
    ${statusView(s)}
    ${s.phase === 'over' ? overView(s) : ''}
    ${ctx.lastSummary ? summaryView(ctx.lastSummary) : ''}
    ${s.phase !== 'draft' ? capturesView(s) : ''}
    ${s.phase === 'draft' ? draftView(s) : teamsView(s)}
    ${s.phase === 'play' && !ctx.editMode && !pending ? gameFormView(s) : ''}
    ${historyView(s, games)}`;

  $('#refresh').onclick = () => guarded(() => renderRun(id));
  if ($('#toggle-edit')) $('#toggle-edit').onclick = () => { ctx.editMode = !ctx.editMode; renderRun(id); };
  if (s.phase === 'draft') bindDraft(s);
  if (ctx.editMode) bindEdit(s);
  if (s.phase === 'play' && !ctx.editMode && !pending) bindGameForm(s);
  if ($('#undo')) bindUndo(games[0]);
  if ($('#flip-result')) bindFlip(games[0]);
  if (s.awaitingKills && !ctx.editMode) bindCaptureKills(s);
  if (s.pendingCaptures?.length && !ctx.editMode) bindCaptures(s);
  if ($('#close-summary')) $('#close-summary').onclick = () => { ctx.lastSummary = null; renderRun(id); };
}

// ---------------------------------------------------------------------------
// Vues
// ---------------------------------------------------------------------------

function statusView(s) {
  let capture;
  if (s.phase !== 'play') capture = '-';
  else if (s.gameNumber + 1 <= R.FREE_CAPTURE_GAMES) capture = `Prochaine victoire (games 1 a ${R.FREE_CAPTURE_GAMES})`;
  else capture = `Game ${R.nextCaptureGame(s)} si victoire`;
  const alive = s.players.reduce((n, p) => n + p.champions.length, 0);
  const dead = s.players.reduce((n, p) => n + p.graveyard.length, 0);
  return `
    <section class="card stats">
      <div class="stat"><b>${s.gameNumber}</b>Games jouees</div>
      <div class="stat"><b>${s.wins} / ${s.losses}</b>Victoires / defaites</div>
      <div class="stat"><b>${R.formatChance(R.bonusPerKill(s.players.length))}</b>Capture bonus par kill</div>
      <div class="stat"><b>${capture}</b>Prochaine capture</div>
      <div class="stat"><b>${alive} / ${dead}</b>Champions vivants / morts</div>
    </section>`;
}

function overView(s) {
  const out = s.players.filter((p) => !p.champions.length).map((p) => esc(p.name)).join(', ');
  return `<section class="card banner"><h3>Partie terminee apres ${s.gameNumber} games</h3>
    <p>${out} n'a plus de champion vivant. Tu peux encore annuler la derniere game si c'etait une erreur de saisie.</p></section>`;
}

function summaryView(sum) {
  const { number, win, events } = sum;
  return `
    <section class="card summary">
      <div class="row between">
        <h3>Game ${number} : <span class="${win ? 'win' : 'loss'}">${win ? 'Victoire' : 'Defaite'}</span></h3>
        <button class="ghost small" id="close-summary">Fermer</button>
      </div>
      <ul>${events.map((e) => `<li>${eventText(e)}</li>`).join('') || '<li>Rien a signaler.</li>'}</ul>
    </section>`;
}

// ---------------------------------------------------------------------------
// Roues de capture : une roue par joueur, lancees une par une dans l'ordre voulu.
// Le tirage se fait au clic (rules.js spinCapture), sur l'etat a jour : un champion
// tire par un joueur disparait des roues des autres.
// ---------------------------------------------------------------------------

const WHEEL_COLORS = ['#2a3446', '#3a3222', '#23382e', '#3a2630', '#2c2a40'];

function capturesView(s) {
  if (s.awaitingKills) return captureKillsView(s);
  const pending = s.pendingCaptures || [];
  const done = (s.captureEvents?.[s.gameNumber] || []).filter((e) => e.type !== 'run_over');
  // Une fois toutes les roues lancees, les resultats restent affiches avec le resume de la game.
  if (!pending.length && !(done.length && ctx.lastSummary?.number === s.gameNumber)) return '';
  return `
    <section class="card summary">
      <h3>Captures de la game ${s.gameNumber}</h3>
      ${pending.length ? `<p class="muted">Lance les roues dans l'ordre que tu veux.${s.settings.allowDuplicates ? '' : ' Un champion tire disparait des roues des autres joueurs.'}</p>` : ''}
      ${done.length ? `<ul>${done.map((e) => `<li>${eventText(e)}</li>`).join('')}</ul>` : ''}
      ${pending.length ? `<div class="wheels">${pending.map((c) =>
        wheelView(R.capturePool(s, c.player, c.kills), c.player, s.players[c.player].name)).join('')}</div>` : ''}
    </section>`;
}

// Saisie de l'equipe adverse et de qui a tue qui (utilisee dans le formulaire de la game).
function enemyBlockView() {
  return `
    <div class="row">${[0, 1, 2, 3, 4].map((i) => `<input class="enemy" list="champ-list" placeholder="Adversaire ${i + 1}" data-i="${i}">`).join('')}</div>
    <p class="muted">Coche les champions que chaque joueur a tues lui-meme (les assists ne comptent pas).</p>
    <div id="kills"></div>`;
}

function bindEnemyBlock(form, s, onChange) {
  const enemies = () => [...new Set($$('.enemy', form).map((i) => champIdFromName(i.value)).filter(Boolean))];
  const drawKills = () => {
    const list = enemies();
    const checked = new Set($$('#kills input:checked', form).map((i) => `${i.dataset.p}:${i.value}`));
    $('#kills').innerHTML = list.length ? `
      <table>
        <tr><th></th>${list.map((id) => `<th><img src="${champImg(id)}" width="28" height="28" alt="" title="${esc(champName(id))}"></th>`).join('')}</tr>
        ${s.players.map((p, pi) => `<tr><td>${esc(p.name)}</td>
          ${list.map((id) => `<td><input type="checkbox" data-p="${pi}" value="${esc(id)}" ${checked.has(`${pi}:${id}`) ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}
      </table>` : '';
  };
  $$('.enemy', form).forEach((i) => { i.onchange = () => { drawKills(); onChange?.(); }; });
  return {
    enemies,
    badEnemy: () => $$('.enemy', form).find((i) => i.value.trim() && !champIdFromName(i.value)),
    kills: () => s.players.map((_, pi) => $$(`#kills input[data-p="${pi}"]:checked`, form).map((i) => i.value)),
  };
}

// Partie enregistree avec l'ancienne version (equipe adverse saisie apres la game).
function captureKillsView(s) {
  return `
    <section class="card summary">
      <h3>Captures de la game ${s.gameNumber} : equipe adverse</h3>
      <form id="capture-kills">
        ${enemyBlockView()}
        <div class="row" style="margin-top:12px"><button id="kills-submit">Valider et passer aux roues</button>
          <span class="muted" id="kills-hint"></span></div>
      </form>
    </section>`;
}

function bindCaptureKills(s) {
  const form = $('#capture-kills');
  const submit = $('#kills-submit');
  const check = () => {
    const bad = block.badEnemy();
    submit.disabled = !!bad;
    $('#kills-hint').textContent = bad ? `Champion inconnu : ${bad.value}` : '';
  };
  const block = bindEnemyBlock(form, s, check);
  form.addEventListener('input', check);

  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    guarded(async () => {
      await saveState(R.setCaptureKills(s, block.kills()).state);
      await renderRun(ctx.run.id);
    });
  };
}

function wheelView(pool, pi, playerName) {
  const n = pool.length;
  const step = 360 / n;
  const pt = (deg, r) => {
    const a = (deg * Math.PI) / 180;
    return [100 + r * Math.sin(a), 100 - r * Math.cos(a)];
  };
  const parts = pool.map((id, k) => {
    const [x0, y0] = pt(k * step, 96);
    const [x1, y1] = pt((k + 1) * step, 96);
    const [ix, iy] = pt((k + 0.5) * step, n === 1 ? 0 : 60);
    const color = WHEEL_COLORS[k % WHEEL_COLORS.length];
    const slice = n === 1
      ? `<circle cx="100" cy="100" r="96" fill="${color}"/>`
      : `<path d="M100 100 L${x0} ${y0} A96 96 0 ${step > 180 ? 1 : 0} 1 ${x1} ${y1} Z" fill="${color}" stroke="#0f1218" stroke-width="2"/>`;
    return `${slice}<image href="${champImg(id)}" x="${ix - 20}" y="${iy - 20}" width="40" height="40"
      transform="rotate(${n === 1 ? 0 : (k + 0.5) * step} ${ix} ${iy})"><title>${esc(champName(id))}</title></image>`;
  }).join('');
  return `
    <div class="wheel-box">
      <b>${esc(playerName)}</b>
      <div class="wheel">
        <div class="pointer"></div>
        <svg viewBox="0 0 200 200" id="wheel-${pi}">
          <circle cx="100" cy="100" r="99" fill="#0f1218" stroke="#c8aa6e" stroke-width="2"/>${parts}
        </svg>
      </div>
      <p class="muted">${n} champion${n > 1 ? 's' : ''} possible${n > 1 ? 's' : ''}</p>
      <button data-spin="${pi}">Lancer la roue</button>
      <p class="wheel-result" id="wheel-res-${pi}" hidden></p>
    </div>`;
}

function bindCaptures(s) {
  $$('[data-spin]').forEach((b) => {
    b.onclick = () => guarded(async () => {
      const pi = Number(b.dataset.spin);
      const entry = s.pendingCaptures.find((c) => c.player === pi);
      const pool = R.capturePool(s, pi, entry.kills);
      $$('[data-spin]').forEach((o) => { o.disabled = true; });

      // Tirage puis enregistrement AVANT l'animation : recharger la page ne permet pas de relancer.
      const res = R.spinCapture(s, pi, ctx.champs.ids);
      await saveState(res.state);

      const won = res.events.find((e) => e.player === s.players[pi].name && ['capture', 'extra_life', 'revive', 'swap'].includes(e.type));
      if (won) {
        const step = 360 / pool.length;
        const k = pool.indexOf(won.champion);
        const angle = 360 * 6 - (k + 0.5) * step + (Math.random() - 0.5) * step * 0.7;
        const svg = $(`#wheel-${pi}`);
        await new Promise((resolve) => {
          svg.addEventListener('transitionend', resolve, { once: true });
          setTimeout(resolve, 6000); // au cas ou l'animation ne se termine pas (onglet en arriere-plan)
          svg.style.transform = `rotate(${angle}deg)`;
        });
        b.hidden = true;
        const out = $(`#wheel-res-${pi}`);
        out.innerHTML = eventText(won);
        out.hidden = false;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      await renderRun(ctx.run.id);
    });
  });
}

// Ou etait le champion capture qui a donne un champion au hasard.
function swapWhere(e) {
  // Anciennes games : le champ "dead" n'existait pas, c'etait toujours un champion mort.
  return e.dead === false ? `deja a ${esc(e.from)}` : `mort chez ${esc(e.from)}`;
}

function eventText(e) {
  const p = esc(e.player);
  const c = `<b>${esc(champName(e.champion))}</b>`;
  switch (e.type) {
    case 'level_up': return `${p} : ${c} passe niveau ${e.level}`;
    case 'life_lost': return `${p} : ${c} perd une vie (${e.cause === 'fatigue' ? 'fatigue' : 'defaite'})`;
    case 'death': return `<span class="loss">${p} : ${c} est mort definitivement</span>`;
    case 'capture': return `<span class="ok">${p} capture ${c}${e.live ? ' (en direct)' : ''}</span>`;
    case 'extra_life': return `<span class="ok">${p} recapture ${c}${e.live ? ' (en direct)' : ''}, qui passe a ${e.lives} vies</span>`;
    case 'revive': return `<span class="ok">${p} recapture ${c}${e.live ? ' (en direct)' : ''} : il revit (niv. ${e.level}, 1 vie)</span>`;
    case 'swap': return e.gift
      ? `<span class="ok">${p} capture ${c}${e.live ? ' (en direct)' : ''}, ${swapWhere(e)} : recoit <b>${esc(champName(e.gift))}</b> au hasard</span>`
      : `${p} capture ${c}, ${swapWhere(e)}, mais aucun champion n'est disponible au hasard`;
    case 'live_lost': return e.cause === 'dead'
      ? `${p} : ${c}, capture en direct, est mort pendant la game`
      : `<span class="loss">${p} perd ${c}, capture en direct (defaite, pas de chance)</span>`;
    case 'no_capture': return `${p} : aucune capture possible`;
    case 'bonus_roll': return e.success
      ? `<span class="ok">Capture bonus ! (${e.kills} kills, ${R.formatChance(e.chance)} de chance)</span>`
      : `Pas de capture bonus (${e.kills} kills, ${R.formatChance(e.chance)} de chance)`;
    case 'run_over': return `<span class="loss">Fin de la partie : ${p} n'a plus de champion</span>`;
    default: return esc(JSON.stringify(e));
  }
}

function fatigueBar(f) {
  return `<div class="fatigue ${f >= R.FATIGUE_MAX - 1 ? 'f4' : ''}" title="Fatigue ${f}/${R.FATIGUE_MAX}">
    ${Array.from({ length: R.FATIGUE_MAX }, (_, i) => `<span class="${i < f ? 'on' : ''}"></span>`).join('')}
  </div>`;
}

function champRow(c, pi, ci) {
  const img = `<img src="${champImg(c.id)}" alt="" loading="lazy">`;
  if (ctx.editMode) {
    return `<div class="champ">${img}<div class="info"><div class="name">${esc(champName(c.id))}</div>
      <div class="edit-row" data-p="${pi}" data-c="${ci}">
        Vies <input type="number" min="0" data-f="lives" value="${c.lives}">
        Niv. <input type="number" min="1" data-f="level" value="${c.level}">
        Fatigue <input type="number" min="0" max="${R.FATIGUE_MAX - 1}" data-f="fatigue" value="${c.fatigue}">
        <label class="inline"><input type="checkbox" data-f="remove"> Retirer</label>
      </div></div></div>`;
  }
  const warn = c.fatigue >= R.FATIGUE_MAX - 1 ? '<div class="warn">Perd une vie s\'il rejoue</div>' : '';
  return `<div class="champ">${img}<div class="info">
      <div class="name">${esc(champName(c.id))}</div>
      <div class="meta"><span>Niv. ${c.level}</span>
        <span class="lives ${c.lives > 1 ? 'extra' : ''}">${c.lives} ${c.lives > 1 ? 'vies' : 'vie'}</span>
        <span>${c.wins}V / ${c.games - c.wins}D</span></div>
      ${fatigueBar(c.fatigue)}${warn}
    </div></div>`;
}

function teamsView(s) {
  return `
    <section class="grid">
      ${s.players.map((p, pi) => `
        <div class="card">
          <h3>${esc(p.name)} <span class="muted">(${p.champions.length})</span></h3>
          ${p.champions.map((c, ci) => champRow(c, pi, ci)).join('') || '<p class="muted">Plus aucun champion.</p>'}
          ${ctx.editMode ? `<div class="row" style="margin-top:8px">
              <input list="champ-list" placeholder="Ajouter un champion" data-add="${pi}">
            </div>` : ''}
          ${p.graveyard.length ? `<div class="graveyard"><h4 class="muted">Cimetiere</h4>
            ${p.graveyard.map((g) => `<div class="champ"><img src="${champImg(g.id)}" alt="" loading="lazy">
              <div class="info"><div class="name">${esc(champName(g.id))}</div>
              <div class="meta">Niv. ${g.level} - mort a la game ${g.game}</div></div></div>`).join('')}
          </div>` : ''}
        </div>`).join('')}
    </section>
    ${ctx.editMode ? `<section class="card"><div class="row">
        <button id="save-edit">Enregistrer les corrections</button>
        <span class="muted">Un champion mis a 0 vie part au cimetiere et devient interdit pour tout le monde.</span>
      </div></section>` : ''}`;
}

function draftView(s) {
  return `
    <section class="card"><p class="muted">Tirage de depart : chaque joueur choisit ${s.settings.choiceCount > 1 ? `1 champion parmi ${s.settings.choiceCount}` : 'son champion'}, ${s.settings.startCount} fois.
      ${s.settings.allowDuplicates ? 'Doublons autorises.' : 'Pas de doublons entre joueurs.'}</p></section>
    <section class="grid">
      ${s.players.map((p, pi) => `
        <div class="card">
          <h3>${esc(p.name)}</h3>
          <div class="mini">${p.champions.map((c) => `<img src="${champImg(c.id)}" title="${esc(champName(c.id))}" alt="">`).join('')}</div>
          ${p.picksLeft > 0 ? `
            <p class="muted">Tirage ${s.settings.startCount - p.picksLeft + 1} / ${s.settings.startCount}</p>
            <div class="offer">${p.offer.map((id) => `
              <button type="button" data-pick="${pi}" data-id="${esc(id)}"><img src="${champImg(id)}" alt="">${esc(champName(id))}</button>`).join('')}
            </div>
            <button class="pick-ok" data-ok="${pi}" disabled>OK</button>` : '<p class="ok">Equipe complete</p>'}
        </div>`).join('')}
    </section>`;
}

// Game a jouer : ecran de depart, puis game en direct (kills notes au fur et a mesure).
function gameFormView(s) {
  return s.live ? liveView(s) : startView(s);
}

function captureInfo(s) {
  const n = s.players.length;
  const end = R.isCaptureOnWin(s)
    ? "Game de capture : en cas de victoire, une roue par joueur avec les champions qu'il a tues."
    : `Capture bonus en cas de victoire : ${R.formatChance(R.bonusPerKill(n))} par kill de l'equipe (${n} joueur${n > 1 ? 's' : ''}).`;
  return `${end} Chaque kill note donne aussi ${R.formatChance(R.LIVE_BASE_CHANCE)} de chance de capturer le champion tue,
    +${R.formatChance(R.LIVE_STEP)} a chaque nouveau kill sur lui.`;
}

function startView(s) {
  return `
    <section class="card">
      <h3>Game ${s.gameNumber + 1}</h3>
      <p class="muted">${captureInfo(s)}</p>
      <form id="game">
        <div class="grid">
          ${s.players.map((p, pi) => `
            <label>${esc(p.name)} joue
              <select name="play-${pi}" required>
                <option value="">Choisir</option>
                ${p.champions.map((c) => `<option value="${esc(c.id)}">${esc(champName(c.id))} - niv. ${c.level}, ${c.lives} vie(s), fatigue ${c.fatigue}</option>`).join('')}
              </select>
            </label>`).join('')}
        </div>
        <h4>Equipe adverse</h4>
        <div class="row">${[0, 1, 2, 3, 4].map((i) => `<input class="enemy" list="champ-list" placeholder="Adversaire ${i + 1}" data-i="${i}">`).join('')}</div>
        <div class="row" style="margin-top:12px"><button id="game-submit" disabled>Commencer la game</button>
          <span class="muted" id="game-hint"></span></div>
      </form>
    </section>`;
}

function killLabel(t, s, pi, id) {
  if (t.reason === 'captured') return '<small class="ok">Capture !</small>';
  // Champion a un pote ou mort chez un pote : champion au hasard. Le sien mort : il revit.
  let note = '';
  if (t.swap) note = `<small class="muted">${t.swap.dead ? 'Mort' : `A ${esc(t.swap.name)}`} : au hasard</small>`;
  else if (s.players[pi].graveyard.some((g) => g.id === id) && !s.players[pi].champions.some((c) => c.id === id)) {
    note = '<small class="muted">Mort : revit</small>';
  }
  return `<small>${t.kills ? `${t.kills} kill${t.kills > 1 ? 's' : ''} - ` : ''}${R.formatChance(t.chance)}</small>${note}`;
}

function killText(s, k) {
  const who = `${esc(s.players[k.player].name)} tue <b>${esc(champName(k.champion))}</b>`;
  if (!k.chance) return `${who} : pas capturable`;
  return k.success
    ? `<span class="ok">${who} : capture ! (${R.formatChance(k.chance)} de chance)</span>`
    : `${who} : rate (${R.formatChance(k.chance)} de chance)`;
}

function liveView(s) {
  const live = s.live;
  const last = live.kills[live.kills.length - 1];
  const total = live.kills.length;
  const captured = live.kills.filter((k) => k.success);
  return `
    <section class="card live">
      <div class="row between">
        <h3>Game ${s.gameNumber + 1} en cours</h3>
        <button class="ghost small" id="cancel-game">Annuler la game</button>
      </div>
      <p class="muted">Clique sur le champion adverse a chaque kill : le tirage de capture se fait tout de suite.</p>
      ${last ? `<p class="kill-flash ${last.success ? 'success' : ''}">${killText(s, last)}</p>` : ''}
      <div class="grid">
        ${s.players.map((p, pi) => {
          const mine = live.kills.filter((k) => k.player === pi).length;
          return `<div class="live-player">
            <h4>${esc(p.name)} <span class="muted">(${esc(champName(live.played[pi]))}) - ${mine} kill${mine > 1 ? 's' : ''}</span></h4>
            <div class="kill-grid">
              ${live.enemies.map((id) => {
                const t = R.liveTarget(s, pi, id);
                return `<button type="button" class="kill-btn ${t.reason ? 'off' : ''}" data-kill="${pi}" data-id="${esc(id)}">
                  <img src="${champImg(id)}" alt=""><span>${esc(champName(id))}</span>${killLabel(t, s, pi, id)}</button>`;
              }).join('')}
            </div>
          </div>`;
        }).join('')}
      </div>
      ${R.isCaptureOnWin(s) ? '' : `<p class="muted">Capture bonus si victoire : ${total} kill${total > 1 ? 's' : ''},
        ${R.formatChance(R.bonusChance(s.players.length, total))} de chance.</p>`}
      ${captured.length ? `<p>Captures en direct : ${captured.map((k) => `<b>${esc(champName(k.champion))}</b> (${esc(s.players[k.player].name)})`).join(', ')}.
        <span class="muted">Gardees si victoire, une chance sur deux si defaite.</span></p>` : ''}
      ${total ? `<details><summary>Kills notes (${total})</summary>
        <ul>${live.kills.map((k) => `<li>${killText(s, k)}</li>`).reverse().join('')}</ul>
        <button class="ghost small" id="undo-kill">Annuler le dernier kill</button>
      </details>` : ''}
      <div class="row" style="margin-top:12px">
        <button id="end-win">Victoire</button>
        <button class="danger" id="end-loss">Defaite</button>
      </div>
    </section>`;
}

function historyView(s, games) {
  const canUndo = games.length > 0 && !ctx.editMode && !s.live;
  return `
    <section class="card history">
      <div class="row between"><h3>Historique</h3>
        ${canUndo ? `<button class="ghost small" id="undo">Annuler la game ${games[0].number}</button>` : ''}
        ${ctx.editMode && games.length && !s.live ? `<button class="small" id="flip-result">Game ${games[0].number} :
          passer en ${games[0].payload.win ? 'defaite' : 'victoire'}</button>` : ''}</div>
      ${games.length ? '' : '<p class="muted">Aucune game jouee.</p>'}
      ${games.map((g) => {
        const pl = g.payload;
        const events = [...pl.events, ...(s.captureEvents?.[g.number] || [])].filter((e) => e.type !== 'level_up');
        const waiting = g.number === s.gameNumber && (s.awaitingKills || s.pendingCaptures?.length);
        return `<div class="game">
          <div class="row between">
            <span><b>Game ${g.number}</b> <span class="${pl.win ? 'win' : 'loss'}">${pl.win ? 'Victoire' : 'Defaite'}</span>
              ${pl.capture ? '<span class="badge draft">Capture</span>' : ''}</span>
            <span class="muted">${new Date(g.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
          </div>
          <div class="muted">${pl.players.map((p) => `${esc(p.name)} : ${esc(champName(p.championId))}`).join(' - ')}</div>
          <ul>${events.map((e) => `<li>${eventText(e)}</li>`).join('')}
            ${waiting ? '<li class="muted">Captures en attente</li>' : ''}</ul>
        </div>`;
      }).join('')}
    </section>`;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function bindDraft(s) {
  const choice = {};
  $$('[data-pick]').forEach((b) => {
    b.onclick = () => {
      const pi = b.dataset.pick;
      choice[pi] = b.dataset.id;
      $$(`[data-pick="${pi}"]`).forEach((o) => o.classList.toggle('selected', o === b));
      $(`[data-ok="${pi}"]`).disabled = false;
    };
  });
  $$('[data-ok]').forEach((b) => {
    b.onclick = () => guarded(async () => {
      b.disabled = true;
      await saveState(R.pickChampion(s, Number(b.dataset.ok), choice[b.dataset.ok], ctx.champs.ids));
      await renderRun(ctx.run.id);
    });
  });
}

function bindGameForm(s) {
  if (s.live) bindLive(s);
  else bindStart(s);
}

function bindStart(s) {
  const form = $('#game');
  const submit = $('#game-submit');
  const enemyIds = () => [...new Set($$('.enemy', form).map((i) => champIdFromName(i.value)).filter(Boolean))];
  const checkForm = () => {
    const played = s.players.map((_, pi) => form[`play-${pi}`].value);
    const bad = $$('.enemy', form).find((i) => i.value.trim() && !champIdFromName(i.value));
    let hint = '';
    if (played.some((v) => !v)) hint = 'Indique le champion joue par chaque joueur.';
    else if (new Set(played).size !== played.length) hint = 'Deux joueurs ne peuvent pas jouer le meme champion.';
    else if (bad) hint = `Champion inconnu : ${bad.value}`;
    else if (!enemyIds().length) hint = "Indique l'equipe adverse.";
    submit.disabled = !!hint;
    $('#game-hint').textContent = hint;
  };
  form.addEventListener('input', checkForm);
  form.addEventListener('change', checkForm);
  checkForm();

  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    guarded(async () => {
      const played = s.players.map((_, pi) => form[`play-${pi}`].value);
      await saveState(R.startGame(s, played, enemyIds()));
      await renderRun(ctx.run.id);
    });
  };
}

function bindLive(s) {
  const lock = () => $$('.live button').forEach((b) => { b.disabled = true; });
  const update = (next) => guarded(async () => {
    lock();
    await saveState(next());
    await renderRun(ctx.run.id);
  });

  $$('[data-kill]').forEach((b) => {
    b.onclick = () => update(() => R.recordKill(s, Number(b.dataset.kill), b.dataset.id).state);
  });
  if ($('#undo-kill')) $('#undo-kill').onclick = () => update(() => R.undoKill(s));
  $('#cancel-game').onclick = () => {
    if (confirm('Annuler cette game ? Les kills notes et les captures en direct seront perdus.')) update(() => R.cancelGame(s));
  };

  const end = (win) => {
    const captured = s.live.kills.filter((k) => k.success).length;
    const warn = !win && captured ? `\n${captured} capture(s) en direct : chacune a une chance sur deux d'etre gardee.` : '';
    if (!confirm(`Terminer la game ${s.gameNumber + 1} sur une ${win ? 'victoire' : 'defaite'} ?${warn}`)) return;
    guarded(async () => {
      lock();
      await finishGame(s, win, ctx.run.version);
    });
  };
  $('#end-win').onclick = () => end(true);
  $('#end-loss').onclick = () => end(false);
}

// Termine la game en direct de l'etat s et l'enregistre (version = version actuelle de la partie).
async function finishGame(s, win, version) {
  const res = R.endGame(s, win, ctx.champs.ids);
  const payload = {
    win,
    capture: res.capture,
    enemies: s.live.enemies,
    players: s.players.map((p, pi) => ({ name: p.name, ...res.input.players[pi] })),
    kills: s.live.kills,
    events: res.events,
  };
  const { error } = await sb.rpc('record_game', {
    p_run: ctx.run.id,
    p_version: version,
    p_number: res.state.gameNumber,
    p_new_state: res.state,
    p_payload: payload,
  });
  if (error) throw error;
  ctx.lastSummary = { number: res.state.gameNumber, win, events: res.events };
  await renderRun(ctx.run.id);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Admin : la derniere game a ete terminee avec le mauvais resultat. On revient a l'etat d'avant
// la fin de game (kills notes compris, sans refaire leurs tirages) et on la termine avec l'autre resultat.
function bindFlip(lastGame) {
  $('#flip-result').onclick = () => guarded(async () => {
    const was = lastGame.payload.win;
    const { data, error } = await sb.from('games').select('state_before').eq('id', lastGame.id).single();
    if (error) throw error;
    const before = data.state_before;
    if (!before.live) {
      throw new Error("Cette game a ete saisie avant la saisie des kills en direct : utilise \"Annuler la game\" puis ressaisis-la.");
    }
    if (!confirm(`Passer la game ${lastGame.number} de ${was ? 'victoire' : 'defaite'} a ${was ? 'defaite' : 'victoire'} ?\n`
      + 'Les kills notes sont gardes. Les captures de fin de game (roues, capture bonus, une chance sur deux '
      + 'en cas de defaite) sont refaites, et ce qui a ete tire a la fin de cette game est annule.')) return;
    R.endGame(before, !was, ctx.champs.ids); // verifie avant de toucher a la partie
    const { error: undoErr } = await sb.rpc('undo_last_game', { p_run: ctx.run.id, p_version: ctx.run.version });
    if (undoErr) throw undoErr;
    ctx.editMode = false;
    await finishGame(before, !was, ctx.run.version + 1);
  });
}

function bindUndo(lastGame) {
  $('#undo').onclick = () => guarded(async () => {
    if (!confirm(`Annuler la game ${lastGame.number} ? L'etat de la partie reviendra a celui d'avant cette game.`)) return;
    const { error } = await sb.rpc('undo_last_game', { p_run: ctx.run.id, p_version: ctx.run.version });
    if (error) throw error;
    ctx.lastSummary = null;
    await renderRun(ctx.run.id);
  });
}

function bindEdit(s) {
  $('#save-edit').onclick = () => guarded(async () => {
    const next = structuredClone(s);
    const removals = [];
    $$('.edit-row').forEach((row) => {
      const pi = Number(row.dataset.p);
      const ci = Number(row.dataset.c);
      const c = next.players[pi].champions[ci];
      c.lives = Math.max(0, parseInt($('[data-f="lives"]', row).value, 10) || 0);
      c.level = Math.max(1, parseInt($('[data-f="level"]', row).value, 10) || 1);
      c.fatigue = Math.min(R.FATIGUE_MAX - 1, Math.max(0, parseInt($('[data-f="fatigue"]', row).value, 10) || 0));
      if ($('[data-f="remove"]', row).checked) removals.push(c);
    });
    next.players.forEach((p) => { p.champions = p.champions.filter((c) => !removals.includes(c)); });

    for (const input of $$('[data-add]')) {
      if (!input.value.trim()) continue;
      const id = champIdFromName(input.value);
      if (!id) throw new Error(`Champion inconnu : ${input.value}`);
      const p = next.players[Number(input.dataset.add)];
      if (p.champions.some((c) => c.id === id)) throw new Error(`${p.name} a deja ${champName(id)}.`);
      p.champions.push({ id, lives: 1, level: 1, fatigue: 0, games: 0, wins: 0 });
    }

    R.buryDead(next, next.gameNumber);
    if (next.phase === 'over' && next.players.every((p) => p.champions.length)) next.phase = 'play';
    if (!next.pendingCaptures?.length && !next.awaitingKills) R.checkEnd(next);
    if (!confirm('Enregistrer les corrections ?')) return;
    await saveState(next);
    ctx.editMode = false;
    await renderRun(ctx.run.id);
  });
}

// ===========================================================================
// Demarrage
// ===========================================================================

async function init() {
  app.innerHTML = '<p class="muted">Chargement...</p>';
  try {
    await loadChampions();
  } catch (e) {
    app.innerHTML = `<p class="error">Impossible de charger la liste des champions (Data Dragon) : ${esc(e.message)}</p>`;
    return;
  }
  const { data } = await sb.auth.getSession();
  await setUser(data.session?.user ?? null);
  window.addEventListener('hashchange', route);
  route();
}

init();
