 function compose(){const n=active(),s=current();if(!n||n.kind==='step')return {rows:[],tools:[],note:'이 단계 자체는 LLM 호출이 아닙니다.',diff:[],mode:null};
  if(state.mode==='proposed')return composeRedesign(n,s);
  if(n.kind==='main'){const live=DATA.calls[current().id+':'+state.node+':'+state.stage];if(live)return live;}
  if(n.kind==='aux'){const rows=[{id:'p:'+n.prompt,label:'주요 지침'}];for(const p of n.extra||[])rows.push({id:'p:'+p,label:'함께 참조'});const input='input:'+n.prompt;if(C[input])rows.push({id:input,label:'이 작업의 원문 자료',aux:true});return {rows,tools:(n.tools||[]).map(t=>C['t:'+t]?'t:'+t:t).filter(t=>C[t]),note:n.note||C['p:'+n.prompt].summary,diff:[],mode:'aux'};}
  const mode=n.mode||'chat',isVoice=mode.startsWith('voice'),isOnboarding=mode.includes('onboarding'),extras=n.extra||[], rows=[];
  for(const id of blocks(mode==='background'&&s.commonBackground?'scheduled':mode)){
   rows.push({id,label:'system'});
   if(C[id].key==='dynamic_state'&&mode==='background'){
    rows.push({id:'background_instruction',label:'위 블록 안의 고정 문장',child:true});
    if(s.commonBackground)rows.push({id:'processing_instruction',label:'같은 수집 경로에서 넣는 고정 문장',child:true});
    if(n.eventData)rows.push({id:n.eventData,label:'위 블록 안의 이번 사건·예약 데이터',child:true});
    rows.push({id:'background_context',label:'위 블록 안의 조회 자료',child:true});
   }
   if(C[id].key==='dynamic_state')for(const p of extras.filter(p=>!['return','return_onboarding','voice_back'].includes(p)))rows.push({id:'p:'+p,label:'이번 상황 · 내부',child:true});
  }
  if(isVoice&&extras.includes('voice_back'))rows.push({id:'p:voice_back',label:'Live 판단 모델에 추가'});
  if(s.id==='email_profile'){rows.push({id:byKey('email','email_output_contract'),label:'이메일 작성 지침 추가'});}
  const books=new Set(n.books||[]);if(mode==='background')books.add('proactive_career');
  for(const b of books)if(!rows.some(r=>C[r.id]?.key==='handbook:'+b))rows.push({id:'h:'+b,label:state.stage!=='first'?'불러온 업무 지침':'선택된 업무 지침'});
  if(state.stage!=='first')rows.push({id:'loaded_guidance',label:'불러온 경우 다음 호출에 추가'});
  rows.push({id:'history',label:'messages · 실제 대화'});
  for(const p of extras.filter(p=>['return','return_onboarding'].includes(p)))rows.push({id:'p:'+p,label:'messages · 출처를 밝힌 앱 이벤트'});
  if(state.stage==='result')rows.push({id:'results',label:'messages · 실행 결과'});
  const tools=n.noTools?[]:n.directTools?n.directTools.map(t=>'t:'+t):(isVoice||isOnboarding)?[isVoice?'tools_voice':'tools_chat']:['tools_core'];
  if(!n.noTools&&!n.directTools&&!isVoice&&!isOnboarding)tools.push('loaders');
  for(const t of n.directTools||mode==='background'?[]:n.tools||[])if(C['c:'+t])tools.push('c:'+t);
  if(mode==='background'&&!n.noTools)for(const t of ['schedules','career_delivery','company_contact'])tools.push('c:'+t);
  if(state.stage!=='first'&&!n.noTools)tools.push('loaded_tools');
  return {rows:rows.filter(r=>C[r.id]),tools:[...new Set(tools)],note:n.note||'현재 조립 순서의 대표 입력입니다. 실제 사용자 자료·도구 허용 목록·선택된 추가 지침은 실행마다 달라집니다.',diff:[],mode};
 }
 // 개선안: research_notes/harper-agent-redesign/README.md 대로 조립한 입력.
 // A separate call either stays (kept), disappears (gone), becomes Harper's own work
 // (folded) or moves to Harper's own run (moved). Situational guides become the
 // event's facts plus a skill.
 const fateLabels={kept:'남는다',gone:'없어진다',folded:'없어진다 · 본체가 직접 한다',moved:'옮긴다 · 같은 Harper의 실행'};
 function redesignFate(n){if(n.kind!=='aux')return 'main';return DATA.redesign.aux[n.prompt]?.fate||'kept';}
 function composeRedesign(n,s){const R=DATA.redesign,aux=n.kind==='aux'?R.aux[n.prompt]:null,fate=redesignFate(n),sc=R.scenarios[s.id]||{},diff=[];
  if(fate==='gone')return {rows:[],tools:[],note:aux.note,diff:[fateLabels.gone+': '+aux.note],mode:'aux',fate};
  if(fate==='kept'){const rows=[{id:'p:'+n.prompt,label:'그대로 남는 별도 호출'}];
   for(const p of n.extra||[]){const skill=R.extras[p]?.skill;rows.push({id:skill?'r:s:'+skill:'p:'+p,label:'함께 참조'});}
   if(C['input:'+n.prompt])rows.push({id:'input:'+n.prompt,label:'이 작업의 원문 자료'});
   rows.push({id:'r:user_context',label:'사용자 맥락'});
   diff.push(fateLabels.kept+': '+(aux?.note||'별도 모델 호출'),'바뀐다: 사용자 맥락을 작업 공간(USER.md·GOAL.md·companies/)에서 만든다');
   return {rows:rows.filter(r=>C[r.id]),tools:(n.tools||[]).map(t=>'t:'+t).filter(t=>C[t]),note:aux?.note||'',diff,mode:'aux',fate};}
  const rows=[{id:'r:harper',label:'항상 · 기본 지침'},{id:'r:skills',label:'항상 · skills 색인'},{id:'r:workspace',label:'항상 · 작업 공간'},{id:C['r:event:'+s.id]?'r:event:'+s.id:'r:event',label:'사건'}];
  for(const p of n.extra||[])if(C['r:fact:'+p])rows.push({id:'r:fact:'+p,label:'사건 안의 사실',child:true});
  if(C['r:bundle:'+s.id])rows.push({id:'r:bundle:'+s.id,label:'이번 일에 필요한 것'});
  const skills=new Set(sc.skills||[]);if(aux?.skill)skills.add(aux.skill);for(const p of n.extra||[])if(R.extras[p]?.skill)skills.add(R.extras[p].skill);
  for(const k of skills)rows.push({id:'r:s:'+k,label:'일의 종류를 알아 처음부터 넣은 skill'});
  if(state.stage==='loaded')rows.push({id:'r:skill_read',label:'필요해서 더 읽은 skill'});
  rows.push({id:'history',label:'messages · 실제 대화'});
  if(state.stage==='result')rows.push({id:'results',label:'messages · 실행 결과'});
  if(aux)diff.push(fateLabels[fate]+': '+aux.note);
  for(const p of n.extra||[]){const x=R.extras[p];if(x?.fact||x?.skill)diff.push('상황별 지침 「'+(C['p:'+p]?.title||p)+'」 → '+[x.fact?'사건의 사실':'',x.skill?x.skill+' skill':''].filter(Boolean).join(' + '));}
  if(n.kind==='main'){
   diff.push('없어진다: 쓸 도구를 미리 고르는 LLM, 도구·지침 불러오기, capability·handbook 목록 → 고정 도구 14개와 skills 색인');
   const mode=n.mode||'chat';
   if(mode==='background')diff.push('합친다: 백그라운드 지침·chat_core → 같은 기본 지침과 사건');
   if(mode.startsWith('voice'))diff.push('합친다: 음성 판단 모델의 별도 지침 → 같은 기본 지침과 음성 채널');
   if(mode.includes('onboarding'))diff.push('합친다: 온보딩 별도 기본 지침 → 같은 기본 지침과 first-conversation skill');
  }
  if(sc.note)diff.push(sc.note);
  return {rows:rows.filter(r=>C[r.id]),tools:R.tools.filter(t=>C[t]),note:sc.note||aux?.note||'재설계 문서대로 조립한 입력입니다. 실제 사건·재료는 실행마다 달라집니다.',diff,mode:n.mode||'chat',fate};
 }
 // One line per call of the case, for the case dialog.
 function redesignCase(s){const R=DATA.redesign;return s.nodes.map((n,i)=>{if(n.kind==='step')return '';const fate=redesignFate(n);
   const text=fate==='main'?'Harper 본체'+((n.extra||[]).filter(p=>R.extras[p]).length?' · 상황별 지침은 사건의 사실과 skill로':''):fateLabels[fate]+' · '+(R.aux[n.prompt]?.note||'별도 모델 호출');
   return `<p>${i+1}. ${esc(n.title)} → ${esc(text)}</p>`;}).join('')+(R.scenarios[s.id]?.note?`<p>${esc(R.scenarios[s.id].note)}</p>`:'');}
