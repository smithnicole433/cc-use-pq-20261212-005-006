import {assertRule,goods,home,item,roomFor} from './catalog.js';
import {fit} from './inspection.js';
import {charge,quote} from '../quote/breakdown.js';

export function assertMeasure(place,room,input) {
  const depth=input?.measuredDepth;
  assertRule(Number.isInteger(depth)&&depth>=200&&depth<=2000,'measure','请提交毫米级实测可用进深',422);
  assertRule(depth<=room.depth,'measure','实测进深不能大于原勘查安装位',422,{measured:depth,room:room.depth});
  const spare=Boolean(input.spare);
  const effective=roomFor(place,room.id,{measuredDepth:depth,spare});
  return {depth,spare,effective};
}

function removalStep(ticket,old,roomId,category) {
  const step=ticket.visits?.steps.find(row=>row.id===roomId+'-'+category+'-remove');
  assertRule(step&&step.completed,'removal','该旧机的现场回收尚未验收，不能发起测量更正',409);
  return step;
}

export function correctionContext(ticket) {
  const place=home(ticket.id);
  const old=place.old.find(row=>ticket.plan?.recycling.some(entry=>entry.id===row.id)
    &&ticket.visits?.steps.some(step=>step.id===row.room+'-'+row.category+'-remove'&&step.completed));
  if(!old) return {available:false};
  const room=place.rooms.find(row=>row.id===old.room);
  const shipped=ticket.shipped?.includes(old.id)??false;
  return {
    available:true,
    room:{id:room.id,title:room.title,category:old.category,spare:Boolean(room.spare),
      originalDepth:room.depth},
    old:{id:old.id,title:old.title,shipped},
    correction:ticket.correction??null,
    state:ticket.state,revision:ticket.revision,
  };
}

function currentRow(ticket,roomId,category) {
  const row=ticket.plan.rows.find(entry=>entry.room===roomId&&item(entry.device).category===category);
  assertRule(row,'removal','当前勘查没有该房间的替换设备，无需更正',409);
  return row;
}

export function pendingTasks(ticket,roomId,category,steps) {
  const prefix=roomId+'-'+category+'-';
  return steps.filter(row=>row.id.startsWith(prefix)&&!row.completed);
}

export function correctionPreview(ticket,input,remaining) {
  const context=correctionContext(ticket);
  assertRule(context.available,'removal','还没有已验收的旧机回收，不能做测量更正',409);
  const place=home(ticket.id);
  const room=place.rooms.find(row=>row.id===context.room.id);
  const {depth,spare,effective}=assertMeasure(place,room,input);
  const current=currentRow(ticket,room.id,context.room.category);
  removalStep(ticket,context.old,room.id,context.room.category);

  const exchange=goods.filter(device=>device.category===context.room.category).map(device=>{
    const fitIssues=fit(place,effective,device);
    const issues=fitIssues.length?fitIssues
      :(remaining.ready?[]:['当日已无安装与验收窗口']);
    const sameDay=issues.length===0;
    return {device:device.id,title:device.title,issues,
      sameDay,blocked:issues.length>0,priceChange:device.cost-item(current.device).cost};
  });
  const restoreAvailable=!context.old.shipped;
  const options={
    restore:{available:restoreAvailable,
      reason:restoreAvailable?null:'旧机已运出，不能按原件恢复',
      retainedHandling:charge.remove},
    exchange:exchange.filter(row=>row.sameDay),
    blocked:exchange.filter(row=>!row.sameDay),
  };
  const estimable=options.exchange[0]??null;
  const estimate=estimable
    ?{device:estimable.device,total:adjustedQuote(ticket,context.old.id,'exchange',estimable.device).total}
    :null;
  return {
    home:ticket.id,room:room.id,roomTitle:room.title,
    measuredDepth:depth,spare,shipped:context.old.shipped,
    current:{device:current.device,title:current.title},
    options,estimate,
    canConfirm:restoreAvailable||options.exchange.length>0,
  };
}

export function adjustedQuote(ticket,oldId,resolution,deviceId=null) {
  if(resolution==='exchange') {
    const device=item(deviceId);
    const target=ticket.plan.recycling.find(row=>row.id===oldId);
    const plan={...ticket.plan,rows:ticket.plan.rows.map(row=>
      row.room===target.room&&item(row.device).category===device.category
        ?{...row,device:device.id,title:device.title}:row)};
    return quote(plan);
  }
  const target=ticket.plan.recycling.find(row=>row.id===oldId);
  const plan={
    ...ticket.plan,
    rows:ticket.plan.rows.filter(row=>row.room!==target.room),
    recycling:ticket.plan.recycling.filter(row=>row.id!==oldId),
  };
  const priced=quote(plan);
  return {...priced,retainedHandling:charge.remove,total:priced.total+charge.remove};
}

export function exchangePlan(ticket,oldId,deviceId) {
  const device=item(deviceId);
  const target=ticket.plan.recycling.find(row=>row.id===oldId);
  const rows=ticket.plan.rows.map(row=>
    row.room===target.room&&item(row.device).category===device.category
      ?{...row,device:device.id,title:device.title,issues:[]}:row);
  return {...ticket.plan,rows};
}

export function restorePlan(ticket,oldId) {
  const target=ticket.plan.recycling.find(row=>row.id===oldId);
  return {
    ...ticket.plan,
    rows:ticket.plan.rows.filter(row=>row.room!==target.room),
    recycling:ticket.plan.recycling.filter(row=>row.id!==oldId),
  };
}

export function assertPreviewChoice(preview,resolution,deviceId=null) {
  if(resolution==='restore') {
    assertRule(preview.options.restore.available,'shipped',
      preview.options.restore.reason??'原件不可恢复',409);
    return;
  }
  assertRule(resolution==='exchange','resolution','请选择恢复原件或换机',422);
  const choice=preview.options.exchange.find(row=>row.device===deviceId);
  assertRule(choice,'unfit','该设备未通过更正测量，不能替换',409);
}
