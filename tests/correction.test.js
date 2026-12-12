import {test} from 'node:test';
import assert from 'node:assert/strict';
import {desk} from '../desk/orders.js';
import {correctionContext,correctionPreview} from '../survey/correction.js';
import {fitRemaining} from '../installation/calendar.js';
import {charge,quote,serviceSteps} from '../quote/breakdown.js';
import {inspection} from '../survey/inspection.js';
import {item} from '../survey/catalog.js';

const when=()=>new Date('2026-12-12T00:00:00Z');
const id='lotus';
const washPlan={items:[{room:'laundry',device:'wash'}],recycling:['lotus-w']};

function requireError(code,fn) {
  assert.throws(fn,error=>{assert.equal(error.code,code);return true;});
}
function openTicket(t,path=':memory:') {
  const work=desk(path,when);
  t.after(()=>work.close());
  let n=0;
  const act=(kind,input={})=>work.operate(id,kind,'lotus-key-'+(++n),
    {revision:work.survey(id).revision,...input});
  act('survey',washPlan);
  act('quote');
  act('schedule',{day:'2026-12-14'});
  const removal=work.roster(id).visits.steps.find(step=>step.id.endsWith('-remove'));
  act('visit',{id:removal.id});
  return {work,act};
}

test('correction is unavailable until the old-machine removal is accepted',t=>{
  const work=desk(':memory:',when);
  t.after(()=>work.close());
  assert.equal(correctionContext({id,plan:null,visits:null}).available,false);
  let n=0;
  const act=(kind,input={})=>work.operate(id,kind,'previsit-'+(++n),
    {revision:work.survey(id).revision,...input});
  act('survey',washPlan);
  act('quote');
  act('schedule',{day:'2026-12-14'});
  assert.equal(work.correction(id).available,false);
  requireError('removal',()=>work.correctionPreview(id,{measuredDepth:600,spare:true}));
  requireError('removal',()=>act('haul',{oldId:'lotus-w'}));
});

test('new measurement changes the actually installable devices and lists both choices',t=>{
  const {work,act}=openTicket(t);
  const context=work.correction(id);
  assert.equal(context.room.spare,true);
  assert.equal(context.old.shipped,false);
  const preview=work.correctionPreview(id,{measuredDepth:600,spare:true});
  assert.equal(preview.measuredDepth,600);
  assert.equal(preview.current.device,'wash');
  assert.deepEqual(preview.options.exchange.map(row=>row.device),['shortwash']);
  assert.deepEqual(preview.options.blocked.map(row=>row.device),['wash']);
  assert.deepEqual(preview.options.blocked[0].issues,['安装位置宽深不足']);
  assert.equal(preview.options.restore.available,true);
  assert.equal(preview.options.restore.retainedHandling,charge.remove);
  assert.equal(preview.estimate.total,
    quote(inspection(id,washPlan.items,washPlan.recycling)).total-30000);
  requireError('measure',()=>work.correctionPreview(id,{measuredDepth:681,spare:true}));
  requireError('measure',()=>work.correctionPreview(id,{measuredDepth:'600',spare:true}));
  act('correct',{measuredDepth:600,spare:true,resolution:'exchange',device:'shortwash'});
});

test('spare socket alone does not rescue a machine that fails the measured depth',t=>{
  const {work}=openTicket(t);
  const unchanged=work.correctionPreview(id,{measuredDepth:680,spare:true});
  assert.deepEqual(unchanged.options.exchange.map(row=>row.device),['wash','shortwash']);
  assert.deepEqual(unchanged.options.blocked,[]);
  const preview=work.correctionPreview(id,{measuredDepth:600,spare:true});
  assert.ok(preview.options.blocked.some(row=>row.device==='wash'));
  assert.deepEqual(preview.options.exchange.map(row=>row.device),['shortwash']);
});

test('haul registers the shipment, forbids restore, but keeps exchange available',t=>{
  const {work,act}=openTicket(t);
  act('haul',{oldId:'lotus-w'});
  assert.equal(work.correction(id).old.shipped,true);
  requireError('shipped',()=>act('haul',{oldId:'lotus-w'}));
  const preview=work.correctionPreview(id,{measuredDepth:600,spare:true});
  assert.equal(preview.options.restore.available,false);
  assert.match(preview.options.restore.reason,/已运出/);
  requireError('shipped',
    ()=>act('correct',{measuredDepth:600,spare:true,resolution:'restore'}));
  assert.equal(preview.options.exchange.length,1);
});

test('exchange preserves accepted work, rebooks only pending tasks and records both devices',t=>{
  const {work,act}=openTicket(t);
  const before=work.roster(id).visits.steps;
  act('correct',{measuredDepth:600,spare:true,resolution:'exchange',device:'shortwash'});
  const after=work.roster(id).visits;
  const removal=after.steps.find(step=>step.id.endsWith('-remove'));
  assert.ok(removal.completed,'已验收的回收动作不能被覆盖');
  assert.deepEqual(after.steps.filter(step=>!step.completed).map(step=>step.id),
    ['laundry-washer-setup','laundry-washer-test']);
  const setup=after.steps.find(step=>step.id.endsWith('-setup'));
  assert.equal(setup.slot,before.find(step=>step.id.endsWith('-setup')).slot);
  const plan=work.survey(id).plan;
  assert.equal(plan.rows[0].device,'shortwash');
  assert.deepEqual(plan.recycling.map(row=>row.id),['lotus-w']);
  const correction=work.history(id).find(row=>row.operation==='correct');
  assert.equal(correction.resolution,'exchange');
  assert.equal(correction.measuredDepth,600);
  const quoteRow=work.pricing(id).estimate;
  assert.equal(quoteRow.takeback[0].handling,charge.remove);
  assert.equal(quoteRow.takeback[0].credit,8500);
});

test('restore drops only the affected room work while retaining the hauling charge',t=>{
  const work=desk(':memory:',when);
  t.after(()=>work.close());
  let n=0;
  const act=(kind,input={})=>work.operate(id,kind,'restore-'+(++n),
    {revision:work.survey(id).revision,...input});
  const both={items:[{room:'laundry',device:'wash'},{room:'kitchen',device:'compact'}],
    recycling:['lotus-w']};
  act('survey',both);
  act('quote');
  const originalTotal=work.pricing(id).estimate.total;
  act('schedule',{day:'2026-12-14'});
  const removal=work.roster(id).visits.steps.find(step=>step.id.endsWith('-remove'));
  act('visit',{id:removal.id});
  act('correct',{measuredDepth:600,spare:true,resolution:'restore'});
  const ticket=work.survey(id);
  assert.deepEqual(ticket.plan.rows.map(row=>row.device),['compact']);
  assert.deepEqual(ticket.plan.recycling,[]);
  const remaining=work.roster(id).visits.steps;
  assert.ok(remaining.find(step=>step.id.endsWith('-remove')).completed);
  assert.ok(remaining.every(step=>!step.id.startsWith('laundry-washer-setup')));
  const estimate=work.pricing(id).estimate;
  const washer=item('wash');
  const expected=originalTotal-(washer.cost+21000+4500)+(8500-5000)+charge.remove;
  assert.equal(estimate.total,expected);
  assert.equal(estimate.retainedHandling,charge.remove);
});

test('single-room restore completes the order and the certificate keeps both records',t=>{
  const {work,act}=openTicket(t);
  act('correct',{measuredDepth:600,spare:true,resolution:'restore'});
  assert.equal(work.survey(id).state,'completed');
  const cert=work.proof(id);
  assert.deepEqual(cert.rows,[]);
  assert.deepEqual(cert.recycled,[]);
  assert.equal(cert.correction.resolution,'restore');
  assert.equal(cert.correction.oldTitle,'旧洗衣机');
  assert.equal(cert.correction.original.title,'静音滚筒洗衣机');
  assert.equal(cert.correction.retainedHandling,charge.remove);
  assert.deepEqual(cert.work.map(row=>row.title),['回收 旧洗衣机']);
  assert.match(work.printable(id),/恢复原机 旧洗衣机/);
  assert.match(work.printable(id),/已发生搬运费用（分） 5000/);
});

test('finished exchange certificate records the original action and final equipment',t=>{
  const {work,act}=openTicket(t);
  act('correct',{measuredDepth:600,spare:true,resolution:'exchange',device:'shortwash'});
  for(const step of work.roster(id).visits.steps.filter(row=>!row.completed)) {
    act('visit',{id:step.id});
  }
  const cert=work.proof(id);
  assert.deepEqual(cert.rows.map(row=>row.title),['短身洗衣机']);
  assert.deepEqual(cert.recycled,['旧洗衣机']);
  assert.equal(cert.correction.original.device,'wash');
  assert.equal(cert.correction.device,'shortwash');
  assert.deepEqual(cert.work.map(row=>row.title),
    ['回收 旧洗衣机','安装 短身洗衣机','验收 短身洗衣机']);
  const text=work.printable(id);
  assert.match(text,/静音滚筒洗衣机 → 短身洗衣机/);
  assert.match(text,/回收 旧洗衣机/);
});

test('a failed fit cannot replace accepted work and leaves the revision untouched',t=>{
  const {work,act}=openTicket(t);
  const revision=work.survey(id).revision;
  requireError('unfit',
    ()=>act('correct',{measuredDepth:600,spare:true,resolution:'exchange',device:'wash'}));
  assert.equal(work.survey(id).revision,revision);
  requireError('resolution',
    ()=>act('correct',{measuredDepth:600,spare:true,resolution:'wait'}));
});

test('next crew only accepts tasks matching the confirmed resolution sequence',t=>{
  const {work,act}=openTicket(t);
  act('correct',{measuredDepth:600,spare:true,resolution:'exchange',device:'shortwash'});
  const progress=work.progress(id);
  const room=progress.rooms.find(row=>row.room==='生活阳台');
  assert.equal(room.done.length,1);
  const setup=room.ready.find(task=>task.label==='安装 短身洗衣机');
  assert.ok(setup);
  const testTask=room.waiting.find(task=>task.label==='验收 短身洗衣机');
  assert.ok(testTask);
  const visits=work.roster(id).visits;
  requireError('dependency',
    ()=>act('visit',{id:visits.steps.find(step=>step.id.endsWith('-test')).id}));
});

test('fitRemaining treats already accepted steps as fixed crew and room occupancy',t=>{
  const {work}=openTicket(t);
  const ticket=work.survey(id);
  const full=work.roster(id).visits;
  const fresh=serviceSteps(work.survey(id).plan)
    .filter(step=>step.id.endsWith('-setup')||step.id.endsWith('-test'));
  const remaining=fitRemaining(id,full.day,
    {...ticket,visits:full},fresh,[]);
  assert.equal(remaining.ready,true);
  assert.deepEqual(remaining.steps.map(step=>step.id),
    ['laundry-washer-setup','laundry-washer-test']);
});

test('correction receipts are idempotent like other operations',t=>{
  const {work}=openTicket(t);
  const body={measuredDepth:600,spare:true,resolution:'exchange',device:'shortwash',
    revision:work.survey(id).revision};
  const first=work.operate(id,'correct','same-correction',body);
  const repeat=work.operate(id,'correct','same-correction',body);
  assert.deepEqual(repeat,{...first,reused:true});
  assert.equal(work.history(id).filter(row=>row.operation==='correct').length,1);
});

test('exchange without a same-day window is not a confirmable choice',t=>{
  const {work}=openTicket(t);
  const row=work.survey(id);
  const ticket={id,...row,visits:work.roster(id).visits,shipped:[]};
  const preview=correctionPreview(ticket,{measuredDepth:600,spare:true},{ready:false});
  assert.ok(preview.options.blocked.some(entry=>entry.device==='shortwash'
    &&entry.issues.includes('当日已无安装与验收窗口')));
  assert.equal(preview.options.exchange.length,0);
  assert.equal(preview.estimate,null);
  assert.equal(preview.canConfirm,preview.options.restore.available);
});

test('fitRemaining reports the blocking task when every crew window is occupied',t=>{
  const {work}=openTicket(t);
  const full=work.roster(id).visits;
  const fresh=serviceSteps(work.survey(id).plan)
    .filter(step=>step.id.endsWith('-setup')||step.id.endsWith('-test'));
  const blockers=[];
  for(const slot of [0,1,2,3,4,5]) {
    blockers.push({id:'blocker-pipe-'+slot,crew:'pipe',slot,section:'其他阳台',
      verb:'占用',skill:'pipe',after:[],completed:null});
    blockers.push({id:'blocker-verify-'+slot,crew:'verify',slot,section:'其他厨房',
      verb:'占用',skill:'verify',after:[],completed:null});
  }
  const busy=fitRemaining(id,full.day,
    {...work.survey(id),visits:full},fresh,[
      {id:'other',state:'scheduled',visits:{day:full.day,steps:blockers}},
    ]);
  assert.equal(busy.ready,false);
  assert.ok(fresh.some(step=>step.id===busy.missing));
});
