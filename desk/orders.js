import {DatabaseSync} from 'node:sqlite';
import {assertRule,details,goods,home,homes,item,listing} from '../survey/catalog.js';
import {emptyInspection,inspection} from '../survey/inspection.js';
import {quote,serviceSteps} from '../quote/breakdown.js';
import {action,crewLoad,days,fitRemaining,schedule,sequence} from '../installation/calendar.js';
import {choices} from '../survey/choice.js';
import {dailyBrief,progress,visitText} from '../installation/progress.js';
import {certificate,printable} from './proof.js';
import {
  adjustedQuote,assertPreviewChoice,correctionContext,correctionPreview,
  exchangePlan,pendingTasks,restorePlan,
} from '../survey/correction.js';

const decode=row=>JSON.parse(row.value);
function canonical(value) {
  if(Array.isArray(value)) return value.map(canonical);
  if(!value||typeof value!=='object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
}
function blank(id) {
  return {id,revision:0,state:'draft',plan:null,quote:null,visits:null,history:[],certificate:null,
    shipped:[],correction:null};
}

export function desk(path,clock=()=>new Date()) {
  const db=new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS orders (home TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY,signature TEXT NOT NULL,value TEXT NOT NULL);
  `);
  const initialize=db.prepare('INSERT OR IGNORE INTO orders VALUES (?,?)');
  for(const home of homes) initialize.run(home.id,JSON.stringify(blank(home.id)));
  const read=db.prepare('SELECT value FROM orders WHERE home=?');
  const list=db.prepare('SELECT value FROM orders ORDER BY rowid');
  const update=db.prepare('UPDATE orders SET value=? WHERE home=?');
  const receipt=db.prepare('SELECT signature,value FROM receipts WHERE id=?');
  const save=db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  const all=()=>list.all().map(decode);

  function lookup(id) {
    const current=read.get(id);
    assertRule(current,'home','找不到该住址',404);
    return decode(current);
  }

  function survey(id) {
    const current=lookup(id);
    return {home:details(id),revision:current.revision,state:current.state,plan:current.plan};
  }
  function correction(id) {
    return correctionContext(lookup(id));
  }
  function pricing(id) {
    const row=lookup(id);
    assertRule(row.plan,'unplanned','请先保存勘查结果');
    return {revision:row.revision,state:row.state,estimate:row.quote??quote(row.plan),quoted:Boolean(row.quote)};
  }
  function roster(id) {
    const row=lookup(id);
    assertRule(row.quote,'unquoted','先确认报价才能安排上门');
    const choices=days.map(day=>{
      const result=sequence(id,serviceSteps(row.plan),day,all(),id);
      return {day,ready:result.ready,missing:result.missing??null};
    });
    return {state:row.state,revision:row.revision,visits:row.visits,choices};
  }
  function proof(id) {
    const row=lookup(id);
    assertRule(row.certificate,'no_certificate','尚未办结全部上门任务',404);
    return row.certificate;
  }

  function baseIds(steps) {
    return steps.map(step=>step.id.replace(/-(setup|test)$/,''));
  }

  function buildCorrectionPreview(current,input) {
    const context=correctionContext(current);
    assertRule(context.available,'removal','还没有已验收的旧机回收，不能做测量更正',409);
    const room=home(current.id).rooms.find(row=>row.id===context.room.id);
    const pending=pendingTasks(current,room.id,context.room.category,current.visits.steps);
    const bases=new Set(baseIds(pending));
    const probe=goods.find(row=>row.category===context.room.category);
    const tentative=serviceSteps(exchangePlan(current,context.old.id,probe.id));
    const hypothetical=tentative.filter(step=>bases.has(step.id.replace(/-(setup|test)$/,'')));
    const remaining=fitRemaining(current.id,current.visits.day,current,hypothetical,all());
    return correctionPreview(current,input,remaining);
  }

  function haul(current,input) {
    assertRule(current.state==='scheduled'||current.state==='servicing','schedule','未排程或已结单');
    const context=correctionContext(current);
    assertRule(context.available,'removal','还没有已验收的旧机回收，不能登记运出',409);
    const oldId=input.oldId;
    assertRule(oldId===context.old.id,'old','只能登记本次已回收的旧机',422);
    assertRule(!current.shipped.includes(oldId),'shipped','该旧机已登记运出',409);
    return {...current,shipped:[...current.shipped,oldId]};
  }

  function correct(current,input,work) {
    assertRule(current.state==='servicing'||current.state==='scheduled','schedule','未排程或已结单');
    const context=correctionContext(current);
    assertRule(context.available,'removal','还没有已验收的旧机回收，不能做测量更正',409);
    const place=home(current.id);
    const room=place.rooms.find(row=>row.id===context.room.id);
    const preview=buildCorrectionPreview(current,input);
    const resolution=input.resolution;
    assertPreviewChoice(preview,resolution,input.device??null);
    const pending=pendingTasks(current,room.id,context.room.category,current.visits.steps);
    const retained=current.visits.steps.filter(step=>!pending.some(task=>task.id===step.id));
    const original=deviceId=>{
      const row=current.plan.rows.find(entry=>entry.room===room.id
        &&item(entry.device).category===context.room.category);
      return {device:row.device,title:row.title};
    };
    let next={...current};
    let record;
    const oldId=context.old.id;
    if(resolution==='exchange') {
      const device=item(input.device);
      next.plan=exchangePlan(current,oldId,device.id);
      const rebuilt=inspection(current.id,next.plan.rows.map(row=>({room:row.room,device:row.device})),
        next.plan.recycling.map(row=>row.id));
      assertRule(rebuilt.ready,'unfit','换机组合未通过现场复核',409);
      next.plan=rebuilt;
      next.quote=adjustedQuote(current,oldId,'exchange',device.id);
      const bases=new Set(baseIds(pending));
      const fresh=serviceSteps(next.plan).filter(step=>bases.has(step.id.replace(/-(setup|test)$/,'')));
      const remaining=fitRemaining(current.id,current.visits.day,{...current,visits:{...current.visits,steps:retained}},
        fresh,work);
      assertRule(remaining.ready,'no_slot','当日已无完整安装与验收窗口',409,{missing:remaining.missing});
      next.visits={...current.visits,steps:[...retained,...remaining.steps]};
      const before=current.correction?.original??original();
      record={room:room.id,roomTitle:room.title,oldId,oldTitle:context.old.title,
        measuredDepth:preview.measuredDepth,spare:preview.spare,
        resolution:'exchange',device:device.id,title:device.title,original:before,
        retainedHandling:current.quote.takeback.find(row=>row.id===oldId)?.handling??null};
    } else {
      next.plan=restorePlan(current,oldId);
      const rebuilt=next.plan.rows.length
        ?inspection(current.id,next.plan.rows.map(row=>({room:row.room,device:row.device})),
          next.plan.recycling.map(row=>row.id)):emptyInspection(current.id);
      next.plan=rebuilt;
      next.quote=adjustedQuote(current,oldId,'restore');
      next.visits={...current.visits,steps:retained};
      const before=current.correction?.original??original();
      record={room:room.id,roomTitle:room.title,oldId,oldTitle:context.old.title,
        measuredDepth:preview.measuredDepth,spare:preview.spare,
        resolution:'restore',device:null,title:null,original:before,
        retainedHandling:next.quote.retainedHandling};
    }
    next.correction=record;
    if(next.visits.steps.every(step=>step.completed)) next.state='completed';
    return next;
  }

  function transition(current,operation,input,at,work) {
    const id=current.id;
    if(operation==='survey') {
      assertRule(['draft','surveyed','quoted','cancelled'].includes(current.state),
        'locked','已有有效上门承诺，需先取消后才能改勘查');
      return {...current,state:'surveyed',plan:inspection(id,input.items,input.recycling),
        quote:null,visits:null,certificate:null,shipped:[],correction:null};
    }
    if(operation==='quote') {
      assertRule(current.state==='surveyed','quote_state','仅可确认当前勘查版报价');
      return {...current,state:'quoted',quote:quote(current.plan)};
    }
    if(operation==='schedule'||operation==='move') {
      const expected=operation==='schedule'?'quoted':'scheduled';
      assertRule(current.state===expected,'schedule_state','当前工单状态不能安排或改期');
      const visits=schedule(id,serviceSteps(current.plan),input.day,all(),id);
      return {...current,state:'scheduled',visits};
    }
    if(operation==='cancel') {
      assertRule(current.state==='scheduled','cancel_state','已开始作业，不能取消整个上门计划');
      return {...current,state:'cancelled',visits:null};
    }
    if(operation==='haul') return haul(current,input);
    if(operation==='correct') return correct(current,input,work);
    assertRule(operation==='visit','action','未知办理动作',404);
    return action(current,input.id,at);
  }

  function operate(id,operation,key,input) {
    assertRule(typeof key==='string'&&/^[\w-]{8,80}$/.test(key),'key','操作号格式不正确',400);
    const signature=JSON.stringify(canonical({id,operation,input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const saved=receipt.get(key);
      if(saved) {
        assertRule(saved.signature===signature,'different_request','操作号已用于其他办理');
        db.exec('COMMIT');
        return {...decode(saved),reused:true};
      }
      const current=lookup(id);
      assertRule(input.revision===current.revision,'stale','请重新读取当前工作版',409,{revision:current.revision});
      const at=clock().toISOString();
      const next=transition(current,operation,input,at,all());
      const revision=current.revision+1;
      next.revision=revision;
      const event={operation,at,revision,state:next.state,day:next.visits?.day??null,
        previousDay:current.visits?.day??null,task:input.id??null,
        oldId:input.oldId??null,
        resolution:operation==='correct'?input.resolution:null,
        measuredDepth:operation==='correct'?input.measuredDepth:null};
      next.history=[...current.history,event];
      if(next.state==='completed') next.certificate=certificate(next,at);
      update.run(JSON.stringify(next),id);
      const result={id,state:next.state,revision};
      save.run(key,signature,JSON.stringify(result));
      db.exec('COMMIT');
      return {...result,reused:false};
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {
    rooms:()=>listing(),
    survey,pricing,roster,operate,proof,correction,
    preview:(id,input)=>inspection(id,input.items,input.recycling),
    variants:(id,input)=>choices(inspection(id,input.items,input.recycling)),
    correctionPreview:(id,input)=>buildCorrectionPreview(lookup(id),input),
    progress:id=>progress(lookup(id)),
    progressText:id=>visitText(progress(lookup(id))),
    history:id=>lookup(id).history,
    workload:day=>crewLoad(all(),day),
    workloadBrief:day=>dailyBrief(crewLoad(all(),day),day),
    printable:id=>printable(proof(id)),
    close:()=>db.close(),
  };
}
