// Injected in the game's module scope. Build 27321324 only.
// Checkpoints use the native save format: transient encounters are NOT preserved.
{
  const originalApi = useGameStore.getState().api;
  const allowed = new Set(MOD_GAME_API_KEYS);
  const custom = ['@place','@zonePoints','@placeDecoration','@removeTreesNear','@finishDemolish',
    '@paint','@eraseTerrain','@elevationEdit','@elevationStroke','@editorApi','@editorStroke','@reopenFamily'];
  for(const name of custom) allowed.add(name);
  const localOnly = /^(get|plan|preview|is|can|list|select|focus|open|visit|returnTo|arm|cancel.*Placement|resolveForum|requestForum|lab|suggestGearStat|gearRoleGuess|gearPlanDefaults|abilityStrength|kitStrength|gearStrength|typicalItemDamage|itemReferences|recipeEconomics|wholeWorld|export|prepareContentPack|worldMapExport|packRevisionDraft|contentPackTierOmissions|mobDefCampTier|dropTableGold|wealthSatisfies|setPlacing|difficultyGateReadout|difficultyTierDeleteCounts|playerGearScoreByLevel|gearPowerBand|achievementQualifiers|pveSeasonStandings|defaultPvpReportFilter|searchPlaces|forecastExpansion|landOffer|frontierGiftPlacement|realmGatePlacement|classAdoption|subclassAdoption|adventurerGen)/;
  const originals = Object.fromEntries(Object.entries(originalApi).filter(([,v])=>typeof v==='function'));
  // These API methods act on the currently open editor. The editor session is UI state,
  // so the command carries it and both seats apply the action to the same instance.
  const editorApi = new Set(['editDungeonAt','eraseDungeonAt','placeDungeonDecor','removeDungeonDecorNear',
    'editPvpMapAt','erasePvpMapAt','placePvpMapDecor','removePvpMapDecorNear']);
  const editorKeys = ['editingInstanceId','editingPvpMapId','instEditTool','pvpEditTool','instPaintTerrain',
    'instPaintTint','instDecorKind','instDecorRot','instDecorTint','instDecorScale','brushSize','editorSymmetry'];
  // Editors are a local UI session. Only the world mutations (status closed,
  // blueprint edits, reopen) are shared; the other seat stays in the world.
  const localEditors = new Set(['openDungeonEditor','closeDungeonEditor','switchDungeonEditor','openPvpMapEditor','closePvpMapEditor']);
  let dispatching = false;
  let nativePlaceDecoration = null, nativeRemoveTreesNear = null, nativeCommitEditorElevationStroke = null;
  const sendable = () => bridge.clientMode && bridge.onCommand && !dispatching;
  function hashText(value) {
    let h = 2166136261;
    const text = String(value);
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  const bridge = {
    clientMode: false,
    onCommand: null,
    onCommandAsync: null,
    acceptsCommands: () => globalThis.__mmosCoopSession?.state().phase === 'active',
    editorState() {
      const s = useGameStore.getState(), out = {};
      for (const key of editorKeys) out[key] = s[key];
      return out;
    },
    storeState(keys) {
      const s = useGameStore.getState(), out = {};
      for (const key of Array.isArray(keys) ? keys : []) out[key] = s[key];
      return out;
    },
    pickQuestGiver(questId,giver) { return originalApi.setQuestGiver(questId,giver,true); },
    pickQuestPatch(questId,patch) { return originalApi.updateQuest(questId,patch); },
    reopenFamily(id) {
      const ids=Array.isArray(id)?id:[id];
      if(this.clientMode && this.onCommand && !dispatching){
        if(!this.acceptsCommands())return {blocked:[]};
        this.onCommand('@reopenFamily',[ids]);
        return {blocked:[]};
      }
      return reopenFamily(sim.ctx,ids);
    },
    reopenPvpMap(id) {
      if(this.clientMode && this.onCommand && !dispatching){
        if(!this.acceptsCommands())return false;
        this.onCommand('setPvpMapStatus',[id,'open']);
        return true;
      }
      return Hw(sim.ctx,id,'open');
    },
    withEditorState(session, fn) {
      const store = useGameStore.getState(), previous = {};
      for (const key of editorKeys) previous[key] = store[key];
      const wasDispatching = dispatching;
      dispatching = true;
      try {
        store.setSnapshot(session || {});
        return fn();
      } finally {
        dispatching = wasDispatching;
        useGameStore.getState().setSnapshot(previous);
      }
    },
    async invokeAsync(api,name,args) {
      // Patched UI handlers await the real result of ordered replay, never a guessed ID.
      try {
        if (this.clientMode) {
          if (!this.onCommandAsync) return undefined;
          return await this.onCommandAsync(name,args);
        }
        return api?.[name]?.(...args);
      } catch (error) {
        console.error('[coop] Editor action cancelled:',String(error.message||error));
        return undefined;
      }
    },
    api: originalApi,
    commandNames: [...allowed],
    async startTestWorld(seed=77331,worldSize=100) {
      if(!menuMode)throw new Error('Test world creation is only available from title screen');
      const game=await createGame({name:'Co-op QA',seed,worldSize});
      writeBootIntent({type:'new',gameId:game.id,seed,name:'Co-op QA',difficulty:'classic',worldSize});
      location.reload();
    },
    snapshot() { return JSON.parse(JSON.stringify(oq(sim.ctx))); },
    apply(data) {
      I0(data);
      if (data.grid.width > sim.ctx.grid.width || data.grid.height > sim.ctx.grid.height)
        throw new Error('Host world exceeds client grid; restart client with matching dimensions');
      // Native loader expects an empty ECS world (it allocates/remaps every entity).
      // Keep ctx/clock/grid identities: renderer and input controllers capture them.
      rB();
      sim.ctx.world=jC();
      sim.ctx.names.clear();
      sim.ctx.paths.paths.clear();
      // Hm appends to the live decoration list; a load must replace it, not double it.
      if(Array.isArray(sim.ctx.decorations))sim.ctx.decorations.length=0;
      else sim.ctx.decorations=[];
      Hm(sim.ctx, structuredClone(data));
      sim.ctx.events.drain();
      useGameStore.getState().setSnapshot({paused:clock.paused,speed:clock.speed});
      return this.summary();
    },
    command(name, args) {
      if(name==='@zonePoints') {
        if(!Array.isArray(args)||args.length!==2||!Number.isInteger(args[0])||!Array.isArray(args[1])||args[1].length<3||args[1].length>4096||
          args[1].some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))throw new Error('Invalid zone polygon');
        const result=Fl(sim.ctx,args[0],args[1]);
        const store=useGameStore.getState();
        if(result.ok){
          store.setSnapshot({zones:buildZoneSnapshots(),zoneControls:buildZoneControlSnapshots(sim.ctx)});
          store.setPlacementHint('');
        }else store.setPlacementHint(placementHintText(result.reason));
        return result.ok;
      }
      if(name==='@place') {
        if(!Array.isArray(args)||args.length!==5)throw new Error('Invalid placement');
        const [kind,x,y,options,rotation]=args;
        if(typeof kind!=='string'||!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(rotation))throw new Error('Invalid placement coordinates');
        const ok=rS(sim.ctx,kind,x,y,options,rotation);
        const store=useGameStore.getState();
        if(ok){
          store.setSnapshot({money:sim.ctx.stats.money,pendingDock:q1()!==-1,
            factions:buildFactionSnapshots(),factionChoices:buildFactionChoices()});
          store.setPlacementHint('');
        }else{
          const validation=uE(sim.ctx,kind,x,y,options);
          if(!validation.ok)store.setPlacementHint(placementHintText(validation.reason));
        }
        return ok;
      }
      if(name==='@placeDecoration') {
        if(!Array.isArray(args)||args.length!==6)throw new Error('Invalid decoration command');
        const [x,y,kind,rot,tint,scale]=args;
        if(!Number.isFinite(x)||!Number.isFinite(y)||typeof kind!=='string')throw new Error('Invalid decoration coordinates');
        dispatching=true;
        try { return nativePlaceDecoration(x,y,kind,rot??undefined,tint??undefined,scale??undefined); }
        finally { dispatching=false; }
      }
      if(name==='@removeTreesNear') {
        if(!Array.isArray(args)||args.length!==2||!Number.isFinite(args[0])||!Number.isFinite(args[1]))throw new Error('Invalid remove command');
        dispatching=true;
        try { return nativeRemoveTreesNear(args[0],args[1]); }
        finally { dispatching=false; }
      }
      if(name==='@finishDemolish') {
        if(!Array.isArray(args)||args.length!==1||!args[0]||typeof args[0]!=='object')throw new Error('Invalid demolish target');
        dispatching=true;
        try { return nativeFinishDemolish(args[0]); }
        finally { dispatching=false; }
      }
      if(name==='@paint') {
        if(!Array.isArray(args)||args.length!==7||!Number.isInteger(args[0])||!Number.isInteger(args[1])||!Number.isInteger(args[2]))
          throw new Error('Invalid paint command');
        dispatching=true;
        try { return groundEditor.paint(args[0],args[1],args[2],args[3]??undefined,args[4]??undefined,args[5]??undefined,args[6]??undefined); }
        finally { dispatching=false; }
      }
      if(name==='@eraseTerrain') {
        if(!Array.isArray(args)||args.length!==2||!Number.isInteger(args[0])||!Number.isInteger(args[1]))throw new Error('Invalid erase command');
        dispatching=true;
        try { return groundEditor.erase(args[0],args[1]); }
        finally { dispatching=false; }
      }
      if(name==='@elevationEdit') {
        if(!Array.isArray(args)||args.length!==2||!args[0]||!['raise','lower'].includes(args[1]))throw new Error('Invalid elevation command');
        dispatching=true;
        try { return groundEditor.applyElevationEdit(args[0],args[1]); }
        finally { dispatching=false; }
      }
      if(name==='@elevationStroke') {
        if(!Array.isArray(args)||args.length!==1||!args[0]||!Array.isArray(args[0].cells))throw new Error('Invalid elevation stroke');
        dispatching=true;
        try { return groundEditor.applyElevationStroke(args[0]); }
        finally { dispatching=false; }
      }
      if(name==='@editorApi') {
        if(!Array.isArray(args)||args.length!==3||!editorApi.has(args[0])||!Array.isArray(args[1]))throw new Error('Invalid editor command');
        return this.withEditorState(args[2],()=>originals[args[0]].apply(originalApi,args[1]));
      }
      if(name==='@editorStroke') {
        if(!Array.isArray(args)||args.length!==5||typeof args[0]!=='boolean'||!Array.isArray(args[1])||!['raise','lower'].includes(args[2]))
          throw new Error('Invalid editor stroke');
        return this.withEditorState(args[4],()=>nativeCommitEditorElevationStroke(args[0],args[1],args[2],args[3]));
      }
      if(name==='@reopenFamily') {
        if(!Array.isArray(args)||args.length!==1||!Array.isArray(args[0])||args[0].some(id=>!Number.isInteger(id)))throw new Error('Invalid reopen command');
        dispatching=true;
        try { return reopenFamily(sim.ctx,args[0]); } finally { dispatching=false; }
      }
      if (!allowed.has(name) || typeof originals[name] !== 'function' || !Array.isArray(args))
        throw new Error('Unsupported co-op command: '+name);
      dispatching=true;
      try { return originals[name].apply(originalApi,args); } finally { dispatching=false; }
    },
    step() {
      // Exactly one native tick per lockstep step. 2x/4x is implemented by the
      // host sending steps faster, not by advancing several ticks in one call:
      // several ticks in one call let wall-clock/UI RNG consumers diverge.
      const speed=clock.speed,paused=clock.paused;
      try {
        clock.speed=1;
        clock.paused=false;
        clock.accumulator=0;
        clock.advance(0.1,sim.step);
      } finally { clock.speed=speed;clock.paused=paused; }
      return clock.tick;
    },
    setRng(state) {
      if(!Number.isFinite(state))throw new Error('Invalid shared RNG state');
      sim.ctx.rng.setState(state);
    },
    contentParts() {
      const grid=sim.ctx.grid;
      const hashArray=values=>{
        let h=2166136261;
        // Large worlds (300x16160 single-player maps) must not hash millions of
        // cells every step. Sample evenly and rely on grid.version for edits.
        const stride=Math.max(1,Math.floor(values.length/20000));
        for(let i=0;i<values.length;i+=stride){h^=(values[i]|0);h=Math.imul(h,16777619);}
        return h>>>0;
      };
      const decorations=sim.ctx.decorations||[];
      let dh=2166136261;
      const dmix=value=>{dh^=(value|0);dh=Math.imul(dh,16777619);};
      dmix(decorations.length);
      for(const item of decorations){dmix(Math.round((item.x||0)*10));dmix(Math.round((item.y||0)*10));dmix(hashText(item.kind||''));}
      const instances=sim.ctx.instances||[];
      let ih=2166136261;
      const imix=value=>{ih^=(value|0);ih=Math.imul(ih,16777619);};
      imix(instances.length);
      for(const instance of instances){
        const blueprint=instance.blueprint||{};
        imix(instance.id||0);
        for(const key of ['ground','elevation']){
          const values=blueprint[key]||[];
          const stride=Math.max(1,Math.floor(values.length/4000));
          imix(values.length);
          for(let i=0;i<values.length;i+=stride)imix(values[i]);
        }
        imix(blueprint.decor?.length||0);imix(blueprint.trees?.length||0);
      }
      return {ground:hashArray(grid.ground||[]),elevation:hashArray(grid.elevation||[]),
        decorations:dh>>>0,instances:ih>>>0,decorCount:decorations.length,instanceCount:instances.length,
        groundLength:(grid.ground||[]).length,elevationLength:(grid.elevation||[]).length,
        version:grid.version||0,elevationVersion:grid.elevationVersion||0};
    },
    contentHash() {
      const parts=this.contentParts();
      let h=2166136261;
      const mix=value=>{h^=(value|0);h=Math.imul(h,16777619);};
      // sim.ctx.grid/decorations describe the ACTIVE space. Two seats may be in
      // different spaces (one edits a dungeon while the other stays on the map),
      // so only space-independent instance blueprints are compared here.
      mix(parts.instances);mix(parts.instanceCount);
      return h>>>0;
    },
    summary() {return {tick:clock.tick,day:clock.currentDay,rng:sim.ctx.rng.getState(),
      worldWidth:sim.ctx.grid.width,worldHeight:sim.ctx.grid.height,
      menu:menuMode,spawners:sim.ctx.mobSpawners.length,items:sim.ctx.items?.defs?.length,
      quests:sim.ctx.quests?.defs?.length,paused:clock.paused,speed:clock.speed,
      content:this.contentHash()};},
    screenToWorld(x,y) {
      const v = new aE(x/window.innerWidth*2-1,1-y/window.innerHeight*2,0.5);
      v.unproject(renderer.rig.camera);
      const origin=renderer.rig.camera.position, dir=v.sub(origin).normalize();
      if(Math.abs(dir.y)<1e-8)return null;
      const t=-origin.y/dir.y; return {x:origin.x+dir.x*t,y:origin.z+dir.z*t};
    },
    worldToScreen(x,y) {const v=new aE(x,0.35,y).project(renderer.rig.camera);return {x:(v.x*.5+.5)*innerWidth,y:(-.5*v.y+.5)*innerHeight};},
    warnings:['Native checkpoints reset transient encounters; deterministic replay is experimental.']
  };
  for(const name of allowed) {
    if(localOnly.test(name)||localEditors.has(name))continue;
    if(typeof originals[name]!=='function')continue;
    originalApi[name]=function(...args){
      if(!dispatching && bridge.clientMode && bridge.onCommand){
        if(editorApi.has(name)) return bridge.onCommand('@editorApi',[name,args,bridge.editorState()]);
        return bridge.onCommand(name,args);
      }
      return originals[name].apply(this,args);
    };
  }
  // Local read/preview helpers must never advance the shared simulation RNG on
  // just one seat. Freeze RNG around every local-only API call.
  const rngLocal = /^(preview|plan|gear|ability|kit|itemReferences|recipeEconomics|export|worldMap|packRevision|contentPack|mobDef|dropTable|wealth|wholeWorld|prepareContentPack|difficultyGateReadout|difficultyTierDeleteCounts|playerGearScoreByLevel|gearPowerBand|achievementQualifiers|pveSeasonStandings|defaultPvpReportFilter|searchPlaces|forecastExpansion|landOffer|frontierGiftPlacement|realmGatePlacement|classAdoption|subclassAdoption|adventurerGen)/;
  for(const name of allowed) {
    if(!rngLocal.test(name))continue;
    if(typeof originals[name]!=='function')continue;
    originalApi[name]=function(...args){
      if(!bridge.clientMode)return originals[name].apply(this,args);
      const state=sim.ctx.rng.getState();
      try{return originals[name].apply(this,args);}finally{sim.ctx.rng.setState(state);}
    };
  }
  // Opening an editor locally also closes the dungeon for everyone else.
  for(const name of ['openDungeonEditor','openPvpMapEditor']){
    const nativeOpen=originals[name];
    if(typeof nativeOpen!=='function')continue;
    originalApi[name]=function(id){
      const result=nativeOpen.apply(this,arguments);
      if(bridge.clientMode&&bridge.onCommand&&!dispatching&&bridge.acceptsCommands()){
        if(name==='openDungeonEditor')bridge.onCommand('setInstanceStatus',[id,'closed']);
        else bridge.onCommand('setPvpMapStatus',[id,'closed']);
      }
      return result;
    };
  }
  const nativePlace=buildInput.callbacks.place;
  buildInput.callbacks.place=function(kind,x,y){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return false;
      bridge.onCommand('@place',[kind,x,y,placementOpts(kind),useGameStore.getState().placeRot]);
      return true;
    }
    return nativePlace.call(this,kind,x,y);
  };
  const nativeCreateZone=buildInput.callbacks.createZone;
  buildInput.callbacks.createZone=function(points){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return false;
      const validation=Bv(sim.ctx,points);
      if(!validation.ok){useGameStore.getState().setPlacementHint(placementHintText(validation.reason));return false;}
      bridge.onCommand('createZone',[points]);
      return true;
    }
    return nativeCreateZone.call(this,points);
  };
  const nativeUpdateZonePoints=buildInput.callbacks.updateZonePoints;
  buildInput.callbacks.updateZonePoints=function(id,points){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return false;
      bridge.onCommand('@zonePoints',[id,points]);
      return true;
    }
    return nativeUpdateZonePoints.call(this,id,points);
  };
  // Main-map decoration and tree tools mutate the world directly, outside the mod API.
  nativePlaceDecoration=buildInput.callbacks.placeDecoration;
  buildInput.callbacks.placeDecoration=function(x,y,kind,rot,tint,scale){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return false;
      bridge.onCommand('@placeDecoration',[x,y,kind,rot??null,tint??null,scale??null]);
      return true;
    }
    return nativePlaceDecoration.call(this,x,y,kind,rot,tint,scale);
  };
  nativeRemoveTreesNear=buildInput.callbacks.removeTreesNear;
  buildInput.callbacks.removeTreesNear=function(x,y){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return false;
      bridge.onCommand('@removeTreesNear',[x,y]);
      return true;
    }
    return nativeRemoveTreesNear.call(this,x,y);
  };
  // Dungeon/PvP editor elevation strokes are callback-only too.
  nativeCommitEditorElevationStroke=buildInput.callbacks.commitEditorElevationStroke;
  buildInput.callbacks.commitEditorElevationStroke=function(pvp,cells,mode,target){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return false;
      bridge.onCommand('@editorStroke',[pvp,cells,mode,target??null,bridge.editorState()]);
      return true;
    }
    return nativeCommitEditorElevationStroke.call(this,pvp,cells,mode,target);
  };
  // Main-map terrain paint and elevation edits live on the ground editor, not the API.
  const nativePaint=groundEditor.paint.bind(groundEditor);
  groundEditor.paint=function(cx,cy,terrain,tint,bridgeStyle,masonry,road){
    if(sendable()){
      if(!bridge.acceptsCommands())return 'noop';
      bridge.onCommand('@paint',[cx,cy,terrain,tint??null,bridgeStyle??null,masonry??null,road??null]);
      return 'ok';
    }
    return nativePaint(cx,cy,terrain,tint,bridgeStyle,masonry,road);
  };
  const nativeErase=groundEditor.erase.bind(groundEditor);
  groundEditor.erase=function(cx,cy){
    if(sendable()){
      if(!bridge.acceptsCommands())return 'noop';
      bridge.onCommand('@eraseTerrain',[cx,cy]);
      return 'ok';
    }
    return nativeErase(cx,cy);
  };
  const nativePlanElevationEdit=groundEditor.planElevationEdit.bind(groundEditor);
  const nativeApplyElevationEdit=groundEditor.applyElevationEdit.bind(groundEditor);
  groundEditor.applyElevationEdit=function(rect,mode){
    if(sendable()){
      if(!bridge.acceptsCommands())return {status:'noop',cells:[]};
      let plan=null;
      try{plan=nativePlanElevationEdit(rect,mode);}catch(error){console.error('[coop] Elevation plan:',String(error.message||error));}
      bridge.onCommand('@elevationEdit',[rect,mode]);
      return plan??{status:'changed',cells:[],blockedCells:0};
    }
    return nativeApplyElevationEdit(rect,mode);
  };
  const nativePlanElevationStroke=groundEditor.planElevationStroke.bind(groundEditor);
  const nativeApplyElevationStroke=groundEditor.applyElevationStroke.bind(groundEditor);
  groundEditor.applyElevationStroke=function(payload){
    if(sendable()){
      if(!bridge.acceptsCommands())return {status:'noop',cells:[]};
      let plan=null;
      try{plan=nativePlanElevationStroke(payload);}catch(error){console.error('[coop] Elevation stroke plan:',String(error.message||error));}
      bridge.onCommand('@elevationStroke',[payload]);
      return plan??{status:'changed'};
    }
    return nativeApplyElevationStroke(payload);
  };
  // Demolish runs through an async confirmation; only the seat that confirmed
  // broadcasts the final target, so both worlds remove the same object once.
  const nativeFinishDemolish=finishDemolish;
  finishDemolish=function(target){
    if(bridge.clientMode && bridge.onCommand && !dispatching){
      if(!bridge.acceptsCommands())return;
      bridge.onCommand('@finishDemolish',[target]);
      return;
    }
    return nativeFinishDemolish(target);
  };
  globalThis.__mmosCoopGame=bridge;
  globalThis.dispatchEvent(new Event('mmos-coop-ready'));
}
