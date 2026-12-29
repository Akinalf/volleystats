/* VolleyStats – lecteur YouTube au-dessus de la saisie en direct.
 * On met en pause, on saisit l'action, la vidéo repart toute seule. Chargé après core.js. */
(function (global) {
  'use strict';
  const VS = global.VS;

  const BACKS = [0.1, 0.25, 0.5, 0.75, 1];
  const SKIPS = [0, 5, 8, 10, 12, 15, 20];
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const SIZES = [1, 0.7, 0.45]; // part de la largeur disponible
  const SIZE_NAMES = { 1: 'grande', 0.7: 'moyenne', 0.45: 'petite' };
  const DEFAULTS = { auto: true, back: 1, skip: 5, rate: 1, size: 1 };
  const REPLAY_LEAD = 4; // secondes avant l'action revue, pour voir arriver la touche
  const API_FAIL = 'Vidéo indisponible : vérifiez la connexion.';
  const ERR_GENERIC = 'Lecture impossible : vérifiez le lien de la vidéo.';
  const ERRORS = {
    100: 'Vidéo introuvable ou privée.',
    101: 'L’intégration est désactivée pour cette vidéo : autorisez-la dans YouTube Studio.',
    150: 'L’intégration est désactivée pour cette vidéo : autorisez-la dans YouTube Studio.',
  };

  /* ====================================================================== */
  /* Lien collé par l'utilisateur                                           */
  /* ====================================================================== */
  const ID_RE = /^[\w-]{11}$/;
  function parseStart(v) {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(v || '');
    return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
  }
  function parseYouTube(text) {
    const s = String(text == null ? '' : text).trim();
    if (ID_RE.test(s)) return { id: s, start: 0 };
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
    const parts = u.pathname.split('/').filter(Boolean);
    let id = null;
    if (host === 'youtu.be') id = parts[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (parts[0] === 'watch') id = u.searchParams.get('v');
      else if (['embed', 'live', 'shorts'].includes(parts[0])) id = parts[1];
    }
    if (!id || !ID_RE.test(id)) return null;
    return { id, start: parseStart(u.searchParams.get('t') || u.searchParams.get('start')) };
  }

  /* ====================================================================== */
  /* API YouTube : chargée une seule fois, à la demande                     */
  /* ====================================================================== */
  let apiPromise = null;
  function loadAPI() {
    if (apiPromise) return apiPromise;
    apiPromise = new Promise((resolve, reject) => {
      if (global.YT && global.YT.Player) { resolve(global.YT); return; }
      const script = document.createElement('script');
      let timer = null;
      const fail = () => {
        clearTimeout(timer); script.remove(); apiPromise = null;
        // Sans ce nettoyage, un nouvel essai croirait le chargement déjà en cours.
        if (global.YT && !global.YT.Player) {
          global.YT = undefined;
          const w = document.getElementById('www-widgetapi-script'); if (w) w.remove();
        }
        reject(new Error(API_FAIL));
      };
      const prev = global.onYouTubeIframeAPIReady;
      global.onYouTubeIframeAPIReady = function () {
        clearTimeout(timer);
        if (typeof prev === 'function') prev.apply(this, arguments);
        resolve(global.YT);
      };
      timer = setTimeout(fail, 15000);
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = fail;
      document.head.appendChild(script);
    });
    return apiPromise;
  }

  /* ====================================================================== */
  /* Préférences et habillage                                               */
  /* ====================================================================== */
  function loadPrefs() {
    const p = Object.assign({}, DEFAULTS, VS.load('videoPrefs', {}));
    if (typeof p.auto !== 'boolean') p.auto = DEFAULTS.auto;
    if (!BACKS.includes(p.back)) p.back = DEFAULTS.back;
    if (!SKIPS.includes(p.skip)) p.skip = DEFAULTS.skip;
    if (!RATES.includes(p.rate)) p.rate = DEFAULTS.rate;
    if (!SIZES.includes(p.size)) p.size = DEFAULTS.size;
    return p;
  }
  function injectStyle() {
    if (document.getElementById('vid-style')) return;
    const css = document.createElement('style'); css.id = 'vid-style';
    css.textContent = '.vid-frame{position:relative;aspect-ratio:16/9;width:calc(min(100%,var(--vidmax,9999px)*16/9)*var(--vidsize,1));min-width:200px;margin:0 auto;background:#000;border-radius:8px;overflow:hidden}'
      + '.vid-frame iframe{position:absolute;inset:0;width:100%;height:100%;border:0}'
      + '.vid-msg{position:absolute;inset:0;z-index:1;display:flex;align-items:center;justify-content:center;padding:16px;text-align:center;background:rgba(7,13,26,.92);color:var(--text)}'
      + '.vid-bar{display:flex;align-items:center;gap:10px;padding:5px 2px 0;font-size:12px;color:var(--muted);flex-wrap:wrap}'
      + '.vid-bar label{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer}'
      + '.vid-bar select{background:var(--panel2);color:var(--text);border:1px solid var(--line);border-radius:7px;padding:3px 4px;font:inherit}'
      + '.vid-bar .vid-sp{flex:1}'
      + '.vid-frame [hidden],.vid-bar [hidden]{display:none!important}'
      + '@media (max-width:760px){.vid-frame{border-radius:0}'
      + '.vid-bar{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}'
      + '.vid-bar::-webkit-scrollbar{display:none}.vid-bar>*{flex:none}.vid-bar .vid-sp{flex:1 0 0}'
      + '.vid-bar label,.vid-bar select,.vid-bar .vs-btn{min-height:34px}}';
    document.head.appendChild(css);
  }
  const fr = (n) => String(n).replace('.', ',');
  function clock(t) {
    const s = Math.floor(t), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    const two = (n) => String(n).padStart(2, '0');
    return (h ? h + ':' + two(m) : m) + ':' + two(s % 60);
  }
  function selectHtml(name, label, values, sel, text, title) {
    const opts = values.map((v) => `<option value="${v}"${v === sel ? ' selected' : ''}>${text(v)}</option>`).join('');
    return `<label${title ? ` title="${title}"` : ''}>${label}<select data-pref="${name}">${opts}</select></label>`;
  }

  /* ====================================================================== */
  /* Lecteur                                                                */
  /* ====================================================================== */
  function createVideo(root, opts) {
    const prefs = loadPrefs();
    let player = null, ready = false, started = false, destroyed = false;
    let lastSeek = null; // dernier saut au clavier {to, at} : la position lue juste après n'est pas encore à jour
    let returnPos = null; // non nul = on revoit une action ; position quittée, proposée par le bouton « Reprendre à »
    let returnTimer = null;
    let skipTimer = null; // contrôle du saut après un point

    injectStyle();
    root.innerHTML = '<div class="vid-frame"><div class="vid-player"></div><div class="vid-msg" role="alert" hidden></div></div>'
      + '<div class="vid-bar">'
      + `<label><input type="checkbox" data-pref="auto"${prefs.auto ? ' checked' : ''}>Reprise auto</label>`
      + selectHtml('back', 'Reculer de', BACKS, prefs.back, (v) => fr(v) + ' s', 'Petit retour en arrière à la reprise, pour ne pas rater la touche suivante')
      + selectHtml('skip', 'Après un point', SKIPS, prefs.skip, (v) => (v ? '+' + v + ' s' : 'pas de saut'), 'Saute le temps mort après un point')
      + selectHtml('rate', 'Vitesse', RATES, prefs.rate, (v) => fr(v) + '×')
      + selectHtml('size', 'Taille', SIZES, prefs.size, (v) => SIZE_NAMES[v], 'Réduit la vidéo pour laisser plus de place à l’historique')
      + '<button type="button" class="vs-btn sm ghost vid-back" hidden></button>'
      + '<span class="vid-sp"></span>'
      + '<button type="button" class="vs-btn sm ghost" data-act="change">Changer</button>'
      + '<button type="button" class="vs-btn sm ghost" data-act="close">Masquer</button>'
      + '</div>';
    const msg = root.querySelector('.vid-msg');
    const backBtn = root.querySelector('.vid-back');
    const bar = root.querySelector('.vid-bar');

    const savePrefs = () => VS.save('videoPrefs', prefs);
    const showMsg = (text) => { msg.textContent = text; msg.hidden = false; };

    function setReturn(t) {
      returnPos = t;
      clearInterval(returnTimer);
      if (t != null) {
        // Une fois la position rattrapée en lecture normale, le bouton n'a plus d'objet.
        let before = false;
        returnTimer = setInterval(() => {
          const now = player.getCurrentTime();
          if (now < t - 1) before = true; else if (before && now >= t) setReturn(null);
        }, 500);
      }
      backBtn.hidden = t == null;
      if (t != null) backBtn.textContent = '↩ Reprendre à ' + clock(t);
    }
    function applySize() {
      root.style.setProperty('--vidsize', prefs.size);
      root.dataset.size = SIZE_NAMES[prefs.size];
    }
    applySize();
    function applyRate() {
      if (ready && player.getPlaybackRate() !== prefs.rate) player.setPlaybackRate(prefs.rate);
    }
    // Seul le bouton ramène à la position quittée : jamais de saut automatique pendant la saisie.
    function goBack() {
      const t = returnPos;
      setReturn(null);
      player.seekTo(t, true);
      player.pauseVideo();
    }

    bar.addEventListener('change', (ev) => {
      const el = ev.target, key = el.dataset.pref;
      if (!key) return;
      prefs[key] = key === 'auto' ? el.checked : +el.value;
      savePrefs();
      if (key === 'rate') applyRate();
      if (key === 'size') applySize();
      el.blur(); // les raccourcis clavier de la page doivent rester actifs
    });
    bar.addEventListener('click', (ev) => {
      const b = ev.target.closest('button'); if (!b) return;
      const act = b.dataset.act;
      if (b === backBtn) { if (ready && returnPos != null) goBack(); }
      else if (act === 'change') { if (opts.onChange) opts.onChange(); }
      else if (act === 'close') { if (opts.onClose) opts.onClose(); }
    });

    // Après un clic dans la vidéo, YouTube garderait le clavier (avec ses propres sauts) : on le rend à la page.
    const frame = root.querySelector('.vid-frame');
    const takeKeysBack = () => setTimeout(() => {
      const el = document.activeElement;
      if (!destroyed && !document.fullscreenElement && el && el.tagName === 'IFRAME' && frame.contains(el)) { el.blur(); global.focus(); }
    }, 150);
    global.addEventListener('blur', takeKeysBack);

    loadAPI().then((YT) => {
      if (destroyed) return;
      player = new YT.Player(root.querySelector('.vid-player'), {
        host: 'https://www.youtube-nocookie.com',
        videoId: opts.id,
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, start: Math.floor(opts.start || 0), origin: location.origin },
        events: {
          onReady: () => { if (destroyed) return; ready = true; applyRate(); },
          onStateChange: (e) => {
            if (destroyed || e.data !== 1) return; // 1 = lecture
            started = true; msg.hidden = true; applyRate();
          },
          // Vitesse changée dans le menu YouTube : on la suit au lieu de la contrer.
          onPlaybackRateChange: (e) => {
            if (destroyed || !RATES.includes(e.data) || e.data === prefs.rate) return;
            prefs.rate = e.data; savePrefs();
            bar.querySelector('select[data-pref="rate"]').value = String(e.data);
          },
          onError: (e) => { if (!destroyed) showMsg(ERRORS[e.data] || ERR_GENERIC); },
        },
      });
    }).catch((e) => { if (!destroyed) showMsg(e && e.message === API_FAIL ? API_FAIL : ERR_GENERIC); });

    return {
      time() {
        if (!ready) return null;
        const t = started ? player.getCurrentTime() : 0;
        return t > 0 ? Math.round(t * 10) / 10 : null;
      },
      afterAction({ point } = {}) {
        const state = ready && started ? player.getPlayerState() : 0; // 0 = terminée, 2 = pause
        if (!state) return;
        const t = player.getCurrentTime();
        if (point) { // temps mort sauté dans tous les cas, en pause comme en lecture
          if (prefs.skip > 0) {
            const target = t + prefs.skip;
            player.seekTo(target, true);
            // Il arrive que YouTube ignore un saut demandé pendant un changement d'état : on le redemande une fois.
            clearTimeout(skipTimer);
            skipTimer = setTimeout(() => { if (ready && player.getCurrentTime() < target - 1) player.seekTo(target, true); }, 600);
          }
          if (prefs.auto) player.playVideo();
        } else if (prefs.auto && state === 2) { // en lecture, une simple action ne touche à rien
          if (prefs.back > 0) player.seekTo(Math.max(0, t - prefs.back), true);
          player.playVideo();
        }
      },
      replay(t) {
        if (!ready || !Number.isFinite(t)) return;
        clearTimeout(skipTimer);
        if (returnPos == null) { const now = started ? player.getCurrentTime() : opts.start || 0; if (now > 0) setReturn(now); }
        player.seekTo(Math.max(0, t - REPLAY_LEAD), true);
        player.playVideo();
      },
      rewindTo(t) {
        if (!ready || !Number.isFinite(t)) return;
        clearTimeout(skipTimer);
        setReturn(null);
        player.pauseVideo();
        player.seekTo(t, true);
        player.pauseVideo(); // un seekTo avant toute lecture la démarrerait
      },
      toggle() {
        if (!ready) return;
        if ([1, 3].includes(player.getPlayerState())) player.pauseVideo(); else player.playVideo(); // 1 = lecture, 3 = chargement
      },
      seekBy(delta) {
        if (!ready) return;
        clearTimeout(skipTimer);
        const now = Date.now(), from = lastSeek && now - lastSeek.at < 700 ? lastSeek.to : player.getCurrentTime();
        lastSeek = { to: Math.max(0, from + delta), at: now };
        player.seekTo(lastSeek.to, true);
      },
      resume() {
        if (ready && prefs.auto && player.getPlayerState() === 2) player.playVideo();
      },
      destroy() {
        destroyed = true; ready = false; clearInterval(returnTimer); clearTimeout(skipTimer); global.removeEventListener('blur', takeKeysBack);
        if (player) { try { player.destroy(); } catch (e) { /* iframe déjà retirée */ } player = null; }
        root.innerHTML = ''; // les écouteurs partent avec les éléments
      },
    };
  }

  VS.parseYouTube = parseYouTube;
  VS.createVideo = createVideo;
})(window);
