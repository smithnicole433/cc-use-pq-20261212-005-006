import {bar,button,card,el,field,form,h,list,money,p} from './dom.js';

export async function render(host,id,nav) {
  const data=await nav.request('correction');
  if(nav.signal.aborted) return;
  if(!data.available) {
    host.replaceChildren(h(2,'现场测量更正',{'data-correction':id}),
      card(p('旧机回收步骤验收后，才能发起现场测量更正。')));
    return;
  }
  let draft={measuredDepth:data.correction?.measuredDepth??data.room.originalDepth,
    spare:data.correction?.spare??data.room.spare};
  const depth=el('input',{type:'number',name:'measuredDepth',min:200,max:data.room.originalDepth,
    value:draft.measuredDepth,required:true});
  const spare=el('input',{type:'checkbox',name:'spare',checked:draft.spare});
  const result=card();
  const payload=()=>({measuredDepth:Number(depth.value),spare:spare.checked});
  async function check() {
    result.textContent='正在核对现场方案…';
    try {
      const report=await nav.preview('correction-preview',payload());
      if(nav.signal.aborted) return;
      renderOptions(report);
    } catch(error) {
      if(!nav.signal.aborted) result.textContent=error.message;
    }
  }
  function renderOptions(report) {
    draft={measuredDepth:report.measuredDepth,spare:report.spare};
    const restore=report.options.restore;
    const rows=report.options.exchange.map(row=>[
      h(4,row.title),
      p('差价 '+money(row.priceChange)),
      bar(button('确认当日换机',()=>nav.submit('correct',
        {...payload(),resolution:'exchange',device:row.device,revision:data.revision}),
        {'data-correct-exchange':row.device})),
    ]);
    const blocked=report.options.blocked.map(row=>[
      h(4,row.title),p(row.issues.join('、'),{class:'error'})]);
    const estimate=report.estimate?card(h(4,'换机后应付 '+money(report.estimate.total)),
      p('已发生的回收搬运费保留在账单中。',{class:'muted'})):null;
    const restoreCard=restore.available
      ?card(h(4,'恢复原机 '+data.old.title),
        p('旧机仍在现场，可恢复原设备，已发生搬运费用 '+money(restore.retainedHandling)+' 保留。'),
        bar(button('确认恢复原机',()=>nav.submit('correct',
          {...payload(),resolution:'restore',revision:data.revision}),{'data-correct-restore':true})))
      :card(h(4,'恢复原机 '+data.old.title),p(restore.reason,{class:'error'}));
    result.replaceChildren(
      card(h(3,'当前可确认方案',{'data-correction-plan':id}),
        p('实测进深 '+report.measuredDepth+' mm · '+(report.spare?'计入备用接口':'未计入备用接口')),
        p('原候选新机 '+report.current.title)),
      restoreCard,
      card(h(4,'当日可换设备'),rows.length?list(rows):p('没有可在当日安装的候选。')),
      blocked.length?card(h(4,'本次测量不通过的设备'),list(blocked)):null,
      estimate,
    );
  }
  const record=data.correction?card(h(3,'已确认的更正'),
    p(data.correction.resolution==='restore'
      ?'已恢复原机 '+data.correction.oldTitle+'，原候选 '+data.correction.original.title+' 不再安装。'
      :'已换机为 '+data.correction.title+'（原候选 '+data.correction.original.title+'）。'),
    p('实测进深 '+data.correction.measuredDepth+' mm · 已保留搬运费 '+money(data.correction.retainedHandling),
      {class:'muted'})):null;
  const haulBar=data.correction?null:bar(button(data.old.shipped?'旧机已登记运出':'登记旧机已运出',
    ()=>nav.submit('haul',{oldId:data.old.id,revision:data.revision}),
    {'data-haul':data.old.id,disabled:data.old.shipped,class:'quiet'}));
  host.replaceChildren(
    h(2,'现场测量更正',{'data-correction':id,'data-revision':data.revision}),
    card(h(3,data.room.title+' · '+data.old.title),
      p('原勘查安装进深 '+data.room.originalDepth+' mm · '
        +(data.room.spare?'该房间存在备用接口':'该房间无备用接口')),
      p(data.old.shipped?'旧机已运出，恢复原件不可用。':'旧机仍在现场，可选择恢复原机。',
        {class:data.old.shipped?'error':'muted'})),
    record,
    haulBar,
    form(check,'核对现场测量','data-correction-check',
      field('实测可用进深（mm）',depth),
      field('计入备用接口',spare)),
    result,
  );
}
