// Opt-in local two-window launch. Ordinary sessions never receive this config.
(async()=>{
  if(window.__mmosLocalTestStarted || !window.mmosCoop?.launchConfig)return;
  window.__mmosLocalTestStarted=true;
  const config=await window.mmosCoop.launchConfig();
  if(!config)return;
  const badge=document.createElement('div');
  badge.style.cssText='position:fixed;left:8px;top:8px;z-index:2147483647;background:#182721;color:#fff;padding:6px 12px;border:1px solid #688776;border-radius:6px;font:13px system-ui;pointer-events:none';
  document.body.append(badge);
  const label=config.mode==='host'?'ХОСТ — окно 1':'ПАРТНЁР — окно 2';
  document.title='MMOS Co-op — '+label;
  const show=text=>{badge.textContent=label+' · '+text;};
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  // The local launcher connects automatically. Fill the panel so manual clicks
  // cannot fail with an empty password or the wrong port, and hide Host/Join.
  const panelHost=document.querySelector('[data-host]'),panelPort=document.querySelector('[data-port]'),panelToken=document.querySelector('[data-token]');
  if(panelHost)panelHost.value=config.host;
  if(panelPort)panelPort.value=String(config.port);
  if(panelToken)panelToken.value=config.token;
  for(const selector of ['[data-start]','[data-join]','[data-stop]','[data-steam]']){const button=document.querySelector(selector);if(button)button.style.display='none';}
  try{
    show('Подготовка…');
    const deadline=Date.now()+300000;
    while(!window.__mmosCoopGame || !window.__mmosCoopSession){
      if(Date.now()>deadline)throw Error('Не удалось загрузить co-op');
      await delay(100);
    }
    const game=window.__mmosCoopGame,session=window.__mmosCoopSession;
    let choice=null;
    if(window.mmosCoop.getWorldChoice)choice=await window.mmosCoop.getWorldChoice().catch(()=>null);
    let expectedSize=choice?.size||config.worldSize;
    try{
      const stored=Number(sessionStorage.getItem('mmos-local-size'));
      if(Number.isInteger(stored)&&stored>0)expectedSize=stored;
    }catch{}
    if(game.summary().menu){
      if(config.mode==='host'){
        show('Выберите сохранение');
        if(window.__mmosCoopLobby)await window.__mmosCoopLobby.open({mode:'local-host',config,title:'MMOS Co-op — сохранение хоста'});
        else throw Error('Лобби не загрузилось');
        return;
      }
      if(sessionStorage.getItem('mmos-local-join-world')){
        show('Мир не создался. Закройте окно и запустите тест снова.');return;
      }
      if(!choice&&window.mmosCoop.getWorldChoice){
        show('Ожидание выбора сохранения хостом…');
        const end=Date.now()+10*60*1000;
        while(Date.now()<end){
          choice=await window.mmosCoop.getWorldChoice().catch(()=>null);
          if(choice?.size>0){expectedSize=choice.size;break;}
          await delay(500);
        }
      }
      if(choice?.saveId){
        const loaded=sessionStorage.getItem('mmos-local-join-loaded');
        if(loaded!==choice.saveId){
          sessionStorage.setItem('mmos-local-join-world','1');
          sessionStorage.setItem('mmos-local-join-loaded',choice.saveId);
          sessionStorage.setItem('mmos-local-size',String(expectedSize));
          localStorage.setItem('mmos.bootIntent',JSON.stringify({type:'load',saveId:choice.saveId,gameId:choice.gameId}));
          show('Загрузка сохранения хоста…');
          location.reload();return;
        }
        show('Сохранение хоста не загрузилось. Закройте окно и повторите.');return;
      }
      sessionStorage.setItem('mmos-local-join-world','1');
      sessionStorage.setItem('mmos-local-size',String(expectedSize));
      show('Создание мира партнёра…');
      await game.startTestWorld(config.seed,expectedSize);
      return;
    }
    if(!choice?.saveId&&(game.summary().worldWidth!==expectedSize||game.summary().worldHeight!==expectedSize))
      throw Error('Размер мира не совпадает с выбранным ('+expectedSize+'×'+expectedSize+').');
    show('Подключение…');
    const joinDeadline=Date.now()+(config.mode==='join'?10*60*1000:60000);
    while(true){
      try{await session.connect(config);break;}
      catch(error){
        await session.stop();
        if(config.mode==='host'||Date.now()>joinDeadline)throw error;
        await delay(500);
      }
    }
    const update=()=>{
      const s=session.state();
      show(s.phase==='active'?'Подключён · шаг '+s.summary.tick+(s.summary.paused?' · пауза':''):s.status);
    };
    update();setInterval(update,500);
  }catch(error){show('Ошибка: '+String(error.message||error));console.error('[coop] Local test:',String(error.message||error));}
})().catch(error=>console.error('[coop] Local test configuration:',String(error.message||error)));
