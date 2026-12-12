import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walkLotus(page,lab,model,origin) {
  const loc=selector=>page.locator(selector);
  const click=selector=>loc(selector).click();
  const wait=selector=>loc(selector).waitFor({state:'visible'});
  const option=(name,value)=>loc('[name="'+name+'"]').selectOption(value);
  const id='lotus';
  await page.goto(origin);
  await wait('[data-home="lotus"]');
  await page.waitForLoadState('networkidle');

  lab.boundary('lotus-survey');
  await click('[data-home="lotus"]');
  await wait('[data-survey="lotus"]');
  await option('laundry-washer','wash');
  await loc('[name="lotus-w"]').check();
  await click('[data-preview-open]');
  await wait('[data-preview-result="true"]');
  await click('[data-save]');
  await wait('[data-survey="lotus"][data-revision="1"]');

  await click('[data-tab="pricing"]');
  await wait('[data-pricing="lotus"]');
  await click('[data-quote]');
  await wait('[data-pricing="lotus"][data-revision="2"]');

  await click('[data-tab="roster"]');
  await wait('[data-roster="lotus"]');
  await option('day','2026-12-14');
  await click('[data-schedule]');
  await wait('[data-day="2026-12-14"]');
  const remove=model.roster(id).visits.steps.find(step=>step.id.endsWith('-remove'));
  await click('[data-visit="'+remove.id+'"]');
  await wait('[data-roster="lotus"][data-revision="4"]');

  lab.boundary('correction');
  const opened=[];
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path.startsWith('/api/')) opened.push(path);
  });
  await click('[data-tab="correction"]');
  await wait('[data-correction="lotus"]');
  await loc('[name="measuredDepth"]').fill('600');
  await loc('[name="spare"]').check();
  await click('[data-correction-check]');
  await wait('[data-correction-plan="lotus"]');
  const requests=lab.rows();
  const correctionPhase=requests.filter(row=>row.phase==='correction');
  assert.ok(opened.every(path=>path.includes('/home/lotus/')),
    '更正阶段不能预载其他住址的设备候选');
  const scriptBytes=correctionPhase.filter(row=>row.category==='script')
    .reduce((sum,row)=>sum+row.wire,0);
  const apiBytes=correctionPhase.filter(row=>row.category!=='script')
    .reduce((sum,row)=>sum+row.wire,0);
  const total=scriptBytes+apiBytes;
  assert.ok(total<=13000,'更正阶段新增脚本与业务数据实传 '+total+' 字节，超过 13000');
  const correctionRequests=correctionPhase.map(row=>({path:row.path,method:row.method,
    status:row.status,wire:row.wire,category:row.category}));

  // shipped old machine: restore must be blocked, exchange remains visible
  await click('[data-haul="lotus-w"]');
  await wait('[data-correction="lotus"][data-revision="5"]');
  assert.equal(model.correction(id).old.shipped,true);
  await loc('[name="measuredDepth"]').fill('600');
  await loc('[name="spare"]').check();
  await click('[data-correction-check]');
  await wait('[data-correction-plan="lotus"]');
  await page.getByText('旧机已运出，不能按原件恢复').waitFor();
  assert.equal(await loc('[data-correct-restore]').count(),0);

  // confirm same-day exchange
  await click('[data-correct-exchange="shortwash"]');
  await wait('[data-correction="lotus"][data-revision="6"]');
  assert.equal(model.survey(id).plan.rows[0].device,'shortwash');
  const retained=model.roster(id).visits.steps.find(step=>step.id.endsWith('-remove'));
  assert.ok(retained.completed);

  // next crew completes the rebooked setup and acceptance by prerequisites
  await click('[data-tab="roster"]');
  await wait('[data-roster="lotus"][data-revision="6"]');
  for(const step of model.roster(id).visits.steps.filter(row=>!row.completed)) {
    await click('[data-visit="'+step.id+'"]');
  }
  await wait('[data-proof="lotus"]');
  const cert=model.proof(id);
  assert.deepEqual(cert.rows.map(row=>row.title),['短身洗衣机']);
  assert.equal(cert.correction.original.device,'wash');
  assert.equal(cert.correction.device,'shortwash');
  assert.deepEqual(cert.work.map(row=>row.title),
    ['回收 旧洗衣机','安装 短身洗衣机','验收 短身洗衣机']);

  lab.boundary('lotus-proof');
  const [download]=await Promise.all([
    page.waitForEvent('download'),page.getByRole('link',{name:'下载完工凭据'}).click(),
  ]);
  const slip=await readFile(await download.path(),'utf8');
  assert.match(slip,/静音滚筒洗衣机 → 短身洗衣机/);
  assert.match(slip,/已发生搬运费用（分） 5000/);
  await page.waitForLoadState('networkidle');
  return {requests:lab.rows(),result:{cert,slip,budget:{scriptBytes,apiBytes,total},correctionRequests}};
}
