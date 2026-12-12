import {home} from '../survey/catalog.js';

export function certificate(work,at) {
  return {
    id:work.id,home:home(work.id).title,revision:work.revision,
    signed:at,day:work.visits.day,amount:work.quote.total,
    quotation:work.quote,
    rows:work.plan.rows.map(({device,title,roomTitle})=>({device,title,roomTitle})),
    recycled:work.plan.recycling.map(item=>item.title),
    correction:work.correction??null,
    retainedHandling:work.correction?.retainedHandling??null,
    work:work.visits.steps.map(row=>({
      title:row.verb,room:row.section,crew:row.crewName,time:row.time,finished:row.completed,
    })),
  };
}

export function printable(record) {
  const headings=[
    '家电换装成果单',record.home,'工作版 '+record.revision,
    '上门日期 '+record.day,'签发 '+record.signed,
    '应付（分） '+record.amount,'',
  ];
  const recovered=record.recycled.length?record.recycled.join('、'):'无';
  const correction=record.correction?[
    '现场测量更正',
    record.correction.roomTitle+' · 实测可用进深 '+record.correction.measuredDepth+' mm',
    (record.correction.resolution==='restore'
      ?'恢复原机 '+record.correction.oldTitle+'（原候选 '+record.correction.original.title+' 不再安装）'
      :'换机 '+record.correction.original.title+' → '+record.correction.title),
    '原动作已验收并保留 · 已发生搬运费用（分） '+record.correction.retainedHandling,'',
  ]:[];
  return [...headings,
    '旧机回收 '+recovered,
    ...record.rows.map(row=>row.roomTitle+' · '+row.title),
    '',...correction,
    ...record.work.map(task=>[
      task.room,task.title,task.crew,'计划 '+task.time,'已办 '+task.finished,
    ].join(' · ')),
    '',
  ].join('\n');
}

export function timeline(events) {
  const words={survey:'保存勘查',quote:'确认报价',schedule:'确定上门',move:'改期',cancel:'取消',
    visit:'完成现场任务',haul:'登记旧机运出',correct:'现场测量更正'};
  return events.map(row=>{
    let description=row.day??row.state;
    if(row.operation==='move') description=row.previousDay+' → '+row.day;
    if(row.operation==='haul') description='旧件 '+row.oldId+' 已运出';
    if(row.operation==='correct') description=(row.resolution==='restore'?'恢复原件':'确认换机')
      +' · 实测进深 '+row.measuredDepth+' mm';
    return {...row,title:words[row.operation],description};
  });
}
