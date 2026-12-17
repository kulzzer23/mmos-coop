(() => {
  if (window.__mmosCoopSession || !window.mmosCoop) return;
  const wire = window.mmosCoop;
  const game = () => window.__mmosCoopGame;
  const localRead = /^(get|plan|preview|is|can|list)[A-Z]/;
  const limit = 100;
  const maxOutstanding = 4, acknowledgementTimeout = 15000;
  let mode = 'offline', phase = 'offline', seq = 0, peer = null;
  let acknowledgedSeq = -1, lastAcknowledgementAt = 0;
  let timer, checkpointTimer, remotePoint, lastCursor = 0, hostSpeed = 1;
  const commands = [], summaries = new Map();
  const pendingResults = new Map();
  let nextRequest = 0;
  const recentSteps = [];
  let mismatch = null;

  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483646;color:#e6eee9;font:13px system-ui;pointer-events:auto';
  panel.innerHTML = '<button data-toggle>Co-op</button><section hidden style="width:285px;padding:12px;margin-top:4px;background:#182721;border:1px solid #526658;border-radius:8px"><strong>Co-op 0.7.1</strong><p>Откройте Sandbox на обоих ПК. При входе загрузится мир хоста.</p><label>Host: свой IP <input data-bind value="0.0.0.0" size="14"></label><br><label>Join: IP хоста <input data-host placeholder="IP из Radmin VPN" size="14"></label><br><label>Port <input data-port type="number" value="47000" min="1024" max="65535"></label><br><label>Password <input data-token type="password" minlength="4" size="14"></label><p><button data-start>Host</button> <button data-join>Join</button> <button data-stop>Stop</button></p><p><button data-steam>Steam-пригласить</button> <button data-saves>Сохранения…</button></p><div role="status">Offline</div></section>';
  document.body.append(panel);
  const find = selector => panel.querySelector(selector);
  find('[data-toggle]').onclick = () => { find('section').hidden = !find('section').hidden; };
  const cursor = document.createElement('div');
  cursor.textContent = '➤ Partner';
  cursor.style.cssText = 'display:none;position:fixed;top:0;left:0;z-index:2147483645;pointer-events:none;color:#fbaf62;text-shadow:0 1px 3px black;font:600 14px system-ui';
  document.body.append(cursor);

  // --- Lobby: host picks the save both clients will share ---------------------
  const pendingKey = 'mmos-coop-pending';
  const savesApi = () => window.mmosDesktop?.saves || (window.mmosCoop?.listGames ? {
    listGames: () => window.mmosCoop.listGames(),
    listSaves: gameId => window.mmosCoop.listSaves(gameId)
  } : null);
  async function collectSaves() {
    const api = savesApi();
    if (!api?.listGames) return [];
    const games = await api.listGames();
    const items = [];
    for (const game of games) {
      let saves = [];
      try { saves = await api.listSaves(game.id); } catch (error) { console.warn('[coop] Save list:', String(error.message || error)); }
      for (const save of saves) items.push({game, save});
    }
    items.sort((a, b) => (b.save.savedAt || 0) - (a.save.savedAt || 0));
    return items;
  }
  function saveLabel({game, save}) {
    const date = new Date(save.savedAt || 0).toLocaleString();
    const kind = save.kind === 'autosave' ? 'автосохранение' : save.kind === 'manual' ? 'сохранение' : (save.kind || 'сохранение');
    return `${game.name || 'MMO'} — ${save.label || save.name || kind} — ${date}`;
  }
  async function openLobby({mode='normal', config=null, title='MMOS Co-op — лобби'}={}) {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(6,12,9,.78);display:flex;align-items:center;justify-content:center;font:14px system-ui;color:#e6eee9';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(580px,92vw);max-height:82vh;overflow:auto;background:#182721;border:1px solid #526658;border-radius:12px;padding:18px;box-shadow:0 12px 40px #0008';
    card.innerHTML = '<h2 style="margin:0 0 6px;font-size:18px"></h2><p style="margin:0 0 12px;color:#a9bdb0">Хост выбирает сохранение. Партнёр получит этот мир при подключении. Сохранения хранятся в профиле теста; для другого ПК используйте экспорт и импорт JSON.</p><select data-save style="width:100%;padding:8px;background:#0f1a15;color:#e6eee9;border:1px solid #526658;border-radius:6px"></select><p data-note style="min-height:18px;color:#fbaf62;margin:8px 0"></p><p style="display:flex;gap:8px;flex-wrap:wrap"><button data-load>Загрузить и хостить</button><button data-new>Новый тестовый мир</button></p><p style="display:flex;gap:8px;flex-wrap:wrap"><button data-single>Из одиночной игры</button><button data-import>Импорт .json…</button><button data-export>Экспорт выбранного</button><button data-refresh>Обновить</button><button data-folder>Папка сохранений</button><button data-cancel>Отмена</button></p>';
    overlay.append(card);
    document.body.append(overlay);
    card.querySelector('h2').textContent = title;
    const select = card.querySelector('[data-save]'), note = card.querySelector('[data-note]');
    const loadButton = card.querySelector('[data-load]'), newButton = card.querySelector('[data-new]');
    let items = [];
    async function refresh() {
      const previous = select.value;
      select.innerHTML = '';
      loadButton.disabled = true;
      try { items = await collectSaves(); }
      catch (error) { items = []; note.textContent = 'Не удалось прочитать сохранения: ' + String(error.message || error); }
      const usable = items;
      if (!items.length) {
        note.textContent = 'Сохранений не найдено. Создайте мир в игре или нажмите «Новый тестовый мир».';
        return;
      }
      for (const item of usable) {
        const option = document.createElement('option');
        option.value = String(items.indexOf(item));
        option.textContent = saveLabel(item);
        select.append(option);
      }
      loadButton.disabled = false;
      if (previous && [...select.options].some(option => option.value === previous)) select.value = previous;
    }
    await refresh();
    const refreshTimer = setInterval(() => {
      if (!overlay.isConnected) { clearInterval(refreshTimer); return; }
      void refresh();
    }, 2000);
    loadButton.onclick = async () => {
      const item = items[Number(select.value)];
      if (!item) return;
      localStorage.setItem('mmos.bootIntent', JSON.stringify({type:'load', saveId:item.save.id, gameId:item.save.gameId || item.game.id}));
      if (mode === 'local-host') {
        try { await window.mmosCoop.setWorldChoice({size:item.game.worldSize || config.worldSize, saveId:item.save.id, gameId:item.save.gameId || item.game.id}); }
        catch (error) { note.textContent = 'Размер мира: ' + String(error.message || error); return; }
        location.reload(); return;
      }
      const options = panelOptions('host');
      if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535 || options.token.length < 4) {
        note.textContent = 'Проверьте порт и пароль (минимум 4 символа).';
        return;
      }
      sessionStorage.setItem(pendingKey, JSON.stringify(options));
      location.reload();
    };
    newButton.onclick = async () => {
      const seed = config?.seed ?? 77331, size = config?.worldSize ?? 100;
      sessionStorage.setItem('mmos-local-world-created', '1');
      if (mode === 'local-host') { try { await window.mmosCoop.setWorldChoice({size, saveId:null, gameId:null}); } catch {} }
      game().startTestWorld(seed, size).catch(error => { note.textContent = String(error.message || error); });
    };
    card.querySelector('[data-refresh]').onclick = () => { note.textContent = ''; void refresh(); };
    card.querySelector('[data-single]').onclick = async () => {
      try {
        const result = await window.mmosCoop.importSinglePlayer();
        note.textContent = 'Импортировано из одиночной игры: ' + result.games + ' миров, ' + result.saves + ' сохранений.';
        await refresh();
      } catch (error) { note.textContent = 'Одиночные сохранения: ' + String(error.message || error); }
    };
    card.querySelector('[data-folder]').onclick = async () => {
      try { const result = await window.mmosCoop.openSaves(); note.textContent = 'Папка: ' + result.path; }
      catch (error) { note.textContent = 'Папка: ' + String(error.message || error); }
    };
    card.querySelector('[data-import]').onclick = async () => {
      try {
        const result = await window.mmosCoop.importSave();
        if (result?.canceled) return;
        note.textContent = 'Импортировано: ' + (result.label || result.id || 'сохранение');
        await refresh();
      } catch (error) { note.textContent = 'Импорт: ' + String(error.message || error); }
    };
    card.querySelector('[data-export]').onclick = async () => {
      const item = items[Number(select.value)];
      if (!item) return;
      try {
        const result = await window.mmosCoop.exportSave({gameId:item.save.gameId || item.game.id, id:item.save.id});
        if (result?.canceled) return;
        note.textContent = 'Экспортировано: ' + result.path;
      } catch (error) { note.textContent = 'Экспорт: ' + String(error.message || error); }
    };
    if (!config) newButton.textContent = 'Новый мир 100×100';
    card.querySelector('[data-cancel]').onclick = () => { clearInterval(refreshTimer); overlay.remove(); };
  }
  async function resumePending() {
    if (typeof sessionStorage === 'undefined') return;
    let raw;
    try { raw = sessionStorage.getItem(pendingKey); } catch { return; }
    if (!raw) return;
    let pending;
    try { pending = JSON.parse(raw); } catch { sessionStorage.removeItem(pendingKey); return; }
    const deadline = Date.now() + 300000;
    while ((!window.__mmosCoopGame || !window.__mmosCoopSession) && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 100));
    const current = window.__mmosCoopGame, session = window.__mmosCoopSession;
    if (!current || !session || current.summary().menu) return;
    sessionStorage.removeItem(pendingKey);
    try { await session.connect(pending); }
    catch (error) { status(String(error.message || error)); }
  }
  window.__mmosCoopLobby = {open:openLobby, collectSaves};

  function status(text) { find('[role=status]').textContent = text; console.info('[coop]', text); }
  function guard(fn) {
    try { return fn(); } catch (error) { fail(error); }
  }
  function freeze() {
    clearInterval(timer); clearTimeout(checkpointTimer);
    timer = checkpointTimer = null;
    commands.length = 0;
    for (const pending of pendingResults.values()) pending.reject(new Error('Co-op session stopped before command completion'));
    pendingResults.clear();
    remotePoint = null;
    cursor.style.display = 'none';
  }
  function fail(error, notify = true) {
    if (mode === 'offline' || phase === 'failed') return;
    const description = String(error?.message || error).slice(0, 400);
    wire.diagnostic?.({reason:description,mode,seq,summary:game()?.summary(),parts:game()?.contentParts?.(),mismatch,recentSteps});
    if (notify && mode === 'host') wire.send({type:'status', error: description});
    phase = 'failed';
    freeze();
    status('Paused: ' + description);
    void wire.close().catch(() => {});
  }
  function summary() {
    const {menu, ...state} = game().summary();
    return JSON.stringify(state);
  }
  function remember(index) {
    summaries.set(index, summary());
    while (summaries.size > limit) summaries.delete(summaries.keys().next().value);
  }
  function runStep(step) {
    if (step.seq !== seq + 1 || step.dt !== 0.1 || !Array.isArray(step.commands) || step.commands.length > limit)
      throw new Error('Invalid step or commands out of order');
    recentSteps.push({seq:step.seq,commands:step.commands.map(c=>String(c?.name).slice(0,100)),before:game().summary()});
    if(recentSteps.length>50)recentSteps.shift();
    const completed = [];
    for (const command of step.commands) {
      validateCommand(command);
      const result = game().command(command.name, command.args);
      if (command.origin === mode && pendingResults.has(command.requestId)) {
        const pending = pendingResults.get(command.requestId);
        if (pending.name !== command.name) throw new Error('Command result does not match request');
        completed.push({id:command.requestId,pending,result});
      }
    }
    if (!game().summary().paused) game().step();
    // The host is authoritative for RNG. Adopt its post-step state so a local
    // preview/system consumer cannot make the shared stream drift over time.
    if (Number.isFinite(step.rng)) game().setRng(step.rng);
    seq = step.seq;
    for (const {id,pending,result} of completed) {
      pendingResults.delete(id);
      pending.resolve(result);
    }
  }
  function validateCommand(command) {
    if (!command || typeof command.name !== 'string' || !Array.isArray(command.args) || command.args.length > 20 ||
        !game().commandNames.includes(command.name) || localRead.test(command.name))
      throw new Error('Unsupported shared command');
    if (command.requestId !== undefined && (!Number.isSafeInteger(command.requestId) || command.requestId < 1))
      throw new Error('Invalid command request ID');
    if (command.origin !== undefined && !['host','join'].includes(command.origin))
      throw new Error('Invalid command origin');
  }
  function commandAsync(name,args) {
    if (phase !== 'active') return Promise.reject(new Error('Co-op session is not active'));
    return new Promise((resolve,reject) => {
      try {
        if (pendingResults.size >= limit) throw new Error('Too many pending command results');
        const value = JSON.parse(JSON.stringify({name,args,requestId:++nextRequest,origin:mode}));
        validateCommand(value);
        pendingResults.set(value.requestId,{name,resolve,reject});
        if (mode === 'host') enqueue(value);
        else wire.send({type:'command',...value});
      } catch (error) { reject(error); fail(error); }
    });
  }
  function command(name,args) {
    if (localRead.test(name)) return game().command(name,args);
    if (phase !== 'active') return undefined;
    return guard(() => {
      const value = JSON.parse(JSON.stringify({name,args}));
      validateCommand(value);
      if (mode === 'host') enqueue(value);
      else wire.send({type:'command', ...value});
      return undefined;
    });
  }
  function enqueue(value) {
    if (commands.length >= limit) throw new Error('Too many pending commands');
    commands.push(value);
  }
  function scheduleHost() {
    if (timer) clearInterval(timer);
    const speed = Math.max(1, Math.min(4, Number(game()?.summary().speed) || 1));
    hostSpeed = speed;
    timer = setInterval(() => guard(tickHost), 100 / speed);
  }
  function tickHost() {
    if (phase !== 'active') return;
    const speed = Math.max(1, Math.min(4, Number(game().summary().speed) || 1));
    if (speed !== hostSpeed) scheduleHost();
    if (seq > acknowledgedSeq && performance.now() - lastAcknowledgementAt >= acknowledgementTimeout)
      throw new Error('Partner acknowledgement timed out after 15 seconds');
    // A background renderer may run slowly. Never outrun its confirmation window.
    if (seq - acknowledgedSeq >= maxOutstanding) return;
    if (seq === acknowledgedSeq) lastAcknowledgementAt = performance.now();
    const step = {type:'step', seq:seq+1, commands:commands.splice(0), dt:0.1};
    runStep(step);
    step.rng = game().summary().rng;
    remember(seq);
    wire.send(step,peer);
  }
  function checkpoint(peerId) {
    if (phase !== 'waiting') return;
    peer = peerId;
    const data = game().snapshot();
    // The host is the source of truth. Applying its own save here duplicated
    // decorations (Hm appends) and made every save-based checkpoint fail at step 0.
    seq = 0; acknowledgedSeq = -1; lastAcknowledgementAt = performance.now();
    summaries.clear(); remember(seq);
    phase = 'checking';
    wire.send({type:'snapshot',seq,data,hash:summary()},peer);
    checkpointTimer=setTimeout(()=>fail('Partner did not confirm the checkpoint'), 10000);
    status('Checking shared world…');
  }
  function onMessage(message, peerId) {
    if (phase === 'failed' || mode === 'offline') return;
    if (message.type === 'status' && message.error) return fail(message.error, false);
    if (message.type === 'requestSnapshot' && mode === 'host') return checkpoint(peerId);
    if (message.type === 'snapshot' && mode === 'join' && phase === 'waiting') {
      clearTimeout(checkpointTimer);
      const local = game().summary();
      // Both seats may already have loaded the same save (local test). Then the
      // checkpoint is already satisfied and must not reload/expand the world again.
      if (message.seq === 0 && typeof message.hash === 'string' && summary() === message.hash) {
        seq = 0;
        phase = 'active';
        wire.send({type:'hash',seq,hash:summary()});
        status('Connected as partner');
        return;
      }
      if (message.seq !== 0 || local.worldWidth !== message.data?.grid?.width || local.worldHeight < message.data?.grid?.height)
        throw new Error('Start both sandbox worlds with identical dimensions');
      game().apply(message.data);
      seq = message.seq;
      phase = 'active';
      wire.send({type:'hash',seq,hash:summary()});
      status('Connected as partner');
      return;
    }
    if (message.type === 'hash' && mode === 'host') {
      if (!Number.isSafeInteger(message.seq) || message.seq < 0 || message.seq > seq)
        throw new Error('Invalid acknowledgement sequence');
      // Repeated/stale confirmations cannot extend the progress timeout.
      if (message.seq <= acknowledgedSeq) return;
      if (message.seq !== acknowledgedSeq + 1 || !summaries.has(message.seq))
        throw new Error('Acknowledgement sequence gap');
      if (summaries.get(message.seq) !== message.hash) {
        mismatch={seq:message.seq,expected:summaries.get(message.seq),actual:String(message.hash).slice(0,4000)};
        throw new Error('Game state differs at step ' + String(message.seq).slice(0,30));
      }
      acknowledgedSeq = message.seq;
      lastAcknowledgementAt = performance.now();
      if (phase === 'checking' && message.seq === 0) {
        clearTimeout(checkpointTimer);
        phase = 'active';
        scheduleHost();
        status('Partner connected');
      }
      return;
    }
    if (phase !== 'active') return;
    if (message.type === 'command' && mode === 'host') {
      validateCommand(message); enqueue({name:message.name,args:message.args,requestId:message.requestId,origin:'join'});
    }
    if (message.type === 'step' && mode === 'join') {
      runStep(message);
      wire.send({type:'hash',seq,hash:summary()});
    }
    if (message.type === 'cursor') {
      remotePoint = Number.isFinite(message.x) && Number.isFinite(message.y) ? {x:message.x,y:message.y} : null;
    }
  }
  wire.onEvent(({type,data}) => {
    if (type === 'message') guard(() => onMessage(data.message,data.peerId));
    if (type === 'disconnect' && (mode === 'join' || data === peer)) fail('Partner disconnected',false);
    if (type === 'error' && (phase === 'active' || phase === 'checking')) fail(data,false);
    if (type === 'steam-join') {
      const info = data || {};
      if (info.host) find('[data-host]').value = info.host;
      if (info.port) find('[data-port]').value = String(info.port);
      if (info.token) find('[data-token]').value = info.token;
      if (game() && !game().summary().menu && mode === 'offline') {
        joinSteam(info).catch(error => status(String(error.message || error)));
      } else {
        status('Приглашение Steam принято. Откройте Sandbox и нажмите Join.');
      }
    }
  });
  async function joinSteam(info) {
    const hosts = [...new Set([info.host, info.lanHost].filter(Boolean))];
    let lastError = null;
    for (const host of hosts) {
      try {
        await connect({mode:'join', host, port:info.port, token:info.token});
        return;
      } catch (error) {
        lastError = error;
        await stop().catch(() => {});
      }
    }
    throw lastError || new Error('В приглашении Steam нет адреса хоста');
  }

  async function connect(options) {
    if (mode !== 'offline') throw new Error('Stop the current session first');
    if (!game() || game().summary().menu) throw new Error('Open a new sandbox first');
    if (!['host','join'].includes(options.mode)) throw new Error('Неизвестный режим Co-op.');
    if (typeof options.token !== 'string' || options.token.length < 4 || options.token.length > 128)
      throw new Error('Пароль сессии должен содержать от 4 до 128 символов.');
    if (options.mode === 'join' && (!options.host || ['0.0.0.0','::'].includes(options.host)))
      throw new Error('Введите IP хоста из Radmin VPN или локальной сети.');
    mode = options.mode; phase = 'waiting'; peer = null; seq = 0;
    acknowledgedSeq = -1; lastAcknowledgementAt = performance.now(); summaries.clear();
    recentSteps.length=0; mismatch=null;
    game().onCommand = command; game().onCommandAsync = commandAsync; game().clientMode = true;
    try {
      const connection = await wire.connect(options);
      if (connection?.error) throw new Error(connection.error);
      if (mode !== options.mode || phase !== 'waiting') return;
      const endpoint = connection?.result;
      status(mode === 'host'
        ? 'Ожидание партнёра' + (endpoint ? ' · ' + endpoint.address + ' / TCP ' + endpoint.port : '') + '…'
        : 'Загружаем мир хоста…');
      if (mode === 'join') {
        checkpointTimer = setTimeout(()=>fail('Host checkpoint timed out'), 10000);
        wire.send({type:'requestSnapshot'});
      }
    } catch (error) {
      if (mode === options.mode && phase === 'waiting') {
        mode = 'offline'; phase = 'offline'; freeze(); peer = null;
        game().clientMode = false; game().onCommand = null; game().onCommandAsync = null;
      }
      throw error;
    }
  }
  async function stop() {
    mode = 'offline'; phase = 'offline'; freeze(); summaries.clear(); peer = null;
    await wire.close();
    if (game()) { game().clientMode = false; game().onCommand = null; game().onCommandAsync = null; }
    status('Offline');
  }
  function panelOptions(mode) {
    const host = mode === 'host' ? find('[data-bind]').value.trim() || '0.0.0.0' : find('[data-host]').value.trim();
    return {mode,host,port:Number(find('[data-port]').value),token:find('[data-token]').value};
  }
  const start = mode => connect(panelOptions(mode)).catch(error => status(String(error.message || error)));
  find('[data-start]').onclick = () => start('host');
  find('[data-join]').onclick = () => start('join');
  find('[data-stop]').onclick = () => stop().catch(error => status(String(error.message || error)));
  find('[data-saves]').onclick = () => openLobby({mode:'normal'}).catch(error => status(String(error.message || error)));
  find('[data-steam]').onclick = () => steamInvite().catch(error => status(String(error.message || error)));
  async function steamInvite() {
    if (!game() || game().summary().menu) throw new Error('Сначала откройте Sandbox');
    const options = panelOptions('host');
    if (mode === 'offline') await connect(options);
    const result = await wire.steamHost({port:options.port, token:options.token, worldSize:game().summary().worldWidth});
    status('Steam-лобби создано. Пригласите друга в Steam. Ваш адрес: ' + result.host + ':' + result.port);
  }
  window.addEventListener('pointermove', event => {
    if (phase !== 'active' || panel.contains(event.target) || performance.now()-lastCursor < 60) return;
    lastCursor = performance.now();
    const point = game().screenToWorld(event.clientX,event.clientY);
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) wire.send({type:'cursor',...point});
  });
  function drawCursor() {
    const point = remotePoint && game().worldToScreen(remotePoint.x,remotePoint.y);
    const visible = point && point.x >= 0 && point.x < innerWidth && point.y >= 0 && point.y < innerHeight;
    cursor.style.display = visible ? 'block' : 'none';
    if (visible) cursor.style.transform = 'translate('+point.x+'px,'+point.y+'px)';
    requestAnimationFrame(drawCursor);
  }
  requestAnimationFrame(drawCursor);
  window.__mmosCoopSession = {connect,stop,command,commandAsync,state:()=>({mode,phase,seq,acknowledgedSeq,pendingResults:pendingResults.size,outstanding:mode==='host'?seq-acknowledgedSeq:0,peer,summary:game()?.summary(),status:find('[role=status]').textContent})};
  void resumePending();
})();
