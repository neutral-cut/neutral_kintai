/** User-owned Drive worker. No app passwords or database credentials are used. */
const PAYROLL_AUTOMATION = Object.freeze({
  registryId: '1yE3Fcu5ZBKfMvI7dv_6kwWFFgDPoXxh_KN1URzWTSOs',
  folderId: '1GyriHN5GatlFwZuIzeEhNVCXM3IcI1_1',
  serviceAccountEmail: 'kintai-sheets@neutral-ai.iam.gserviceaccount.com',
  tab: '勤怠連携台帳',
  seed: ['2026-11-21', '2026-12-20', '2026年11-12月', '1yE3Fcu5ZBKfMvI7dv_6kwWFFgDPoXxh_KN1URzWTSOs'],
});
const REGISTRY_HEADERS = ['開始日', '終了日', '期間', 'ファイルID', 'URL', '状態', 'コピー元ID', '更新日時', '詳細'];

function installPayrollAutomation() {
  // Resolves folder access during the one-time authorization, before scheduling.
  DriveApp.getFolderById(PAYROLL_AUTOMATION.folderId).getName();
  const registry = payrollRegistry_();
  if (registry.getLastRow() < 2) {
    const s = PAYROLL_AUTOMATION.seed;
    payrollWriteRow_(registry, 2, {start:s[0], end:s[1], label:s[2]}, s[3], 'READY', '', '既存の連携済みファイル');
  }
  // Create first so a failed installation leaves the previous trigger intact.
  const created = ScriptApp.newTrigger('runPayrollFileAutomation').timeBased().everyHours(1).create();
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'runPayrollFileAutomation' && t.getUniqueId() !== created.getUniqueId()) ScriptApp.deleteTrigger(t);
  });
  runPayrollFileAutomation();
}

function runPayrollFileAutomation() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const registry = payrollRegistry_();
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    // Catch up in order without creating an unbounded number of workbooks.
    for (let n = 0; n < 3; n++) {
      const entries = payrollEntries_(registry);
      const ready = entries.filter(function(e) {return e.status === 'READY';}).sort(function(a,b) {return a.end.localeCompare(b.end);});
      if (!ready.length) throw new Error('初期ファイルが台帳にありません。installPayrollAutomationを実行してください。');
      const source = ready[ready.length - 1];
      const next = payrollNextPeriod_(source.end);
      if (next.end >= today) return; // Never prepare/clear a not-yet-ended period.
      payrollPrepare_(registry, next, source, entries);
    }
  } finally { lock.releaseLock(); }
}

function payrollNextPeriod_(endKey) {
  const p = endKey.split('-').map(Number);
  const startDate = new Date(Date.UTC(p[0], p[1]-1, p[2]+1));
  const endDate = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth()+1, 20));
  return payrollPeriod_(startDate.toISOString().slice(0,10), endDate.toISOString().slice(0,10));
}

function payrollPeriod_(start, end) {
  const a = start.split('-').map(Number), b = end.split('-').map(Number);
  const crossing = a[0] !== b[0];
  return {
    start:start, end:end,
    label:crossing ? a[0]+'年'+a[1]+'月-'+b[0]+'年'+b[1]+'月' : a[0]+'年'+a[1]+'-'+b[1]+'月',
    filename:crossing ? a[0]+'/'+a[1]+'-'+b[0]+'/'+b[1]+' 給与計算' : a[0]+'/'+a[1]+'-'+b[1]+' 給与計算',
  };
}

function payrollRegistry_() {
  const book = SpreadsheetApp.openById(PAYROLL_AUTOMATION.registryId);
  const tab = book.getSheetByName(PAYROLL_AUTOMATION.tab) || book.insertSheet(PAYROLL_AUTOMATION.tab);
  tab.getRange(1,1,500,9).setNumberFormat('@');
  tab.getRange(1,1,1,9).setValues([REGISTRY_HEADERS]);
  tab.setFrozenRows(1);
  if (!tab.isSheetHidden()) tab.hideSheet();
  return tab;
}

function payrollEntries_(tab) {
  if (tab.getLastRow() < 2) return [];
  return tab.getRange(2,1,tab.getLastRow()-1,9).getDisplayValues().map(function(r,i) {
    return {row:i+2,start:r[0],end:r[1],label:r[2],id:r[3],status:r[5],sourceId:r[6]};
  }).filter(function(r) {return r.start;});
}

function payrollWriteRow_(tab, row, period, id, status, sourceId, message) {
  tab.getRange(row,1,1,9).setValues([[
    period.start, period.end, period.label, id, id ? 'https://docs.google.com/spreadsheets/d/'+id+'/edit' : '',
    status, sourceId, new Date().toISOString(), message || '',
  ]]);
  SpreadsheetApp.flush();
}

function payrollDrive_(path, method, body) {
  const options = {method:method || 'get', headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()}, muteHttpExceptions:true};
  if (body) {options.contentType='application/json';options.payload=JSON.stringify(body);}
  const response = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/'+path, options);
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error('Google Drive処理に失敗しました ('+code+'): '+response.getContentText().slice(0,500));
  const text = response.getContentText();
  return text ? JSON.parse(text) : {};
}

function payrollPrepare_(registry, period, source, entries) {
  const matched = entries.filter(function(e) {return e.start===period.start && e.end===period.end;});
  if (matched.length > 1) throw new Error('同じ期間の台帳行が複数あります: '+period.label);
  const prior = matched[0];
  if (prior && prior.status === 'READY') return;
  const row = prior ? prior.row : registry.getLastRow()+1;
  const key = period.start+'/'+period.end;
  let file;
  let page = '';
  const candidates = [];
  do {
    const query = "'"+PAYROLL_AUTOMATION.folderId+"' in parents and trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet'";
    const response = payrollDrive_('files?q='+encodeURIComponent(query)+'&pageSize=100&fields=nextPageToken,files(id,name,appProperties)'+(page?'&pageToken='+encodeURIComponent(page):''));
    (response.files || []).forEach(function(f) {
      const name = (f.name || '').replace(/\s/g,'');
      const legacy = period.start.slice(0,4)+'/'+Number(period.start.slice(5,7))+'-'+Number(period.end.slice(5,7))+'給与計算';
      if ((f.appProperties || {}).neutralPayrollPeriod === key || name === period.filename.replace(/\s/g,'') || name === legacy) candidates.push(f);
    });
    page = response.nextPageToken || '';
  } while (page);
  if (candidates.length > 1) throw new Error('同じ期間の給与ファイルが複数あります: '+period.label);
  if (prior && prior.id) {
    file = payrollDrive_('files/'+encodeURIComponent(prior.id)+'?fields=id,name,appProperties,trashed');
    if (file.trashed || (candidates.length && candidates[0].id!==file.id)) throw new Error('作成途中のファイルを特定できません。');
  } else file = candidates[0];
  if (!file) {
    file = payrollDrive_('files/'+encodeURIComponent(source.id)+'/copy?fields=id,name,appProperties', 'post', {
      name:period.filename, parents:[PAYROLL_AUTOMATION.folderId],
      appProperties:{neutralPayrollPeriod:key,neutralPayrollState:'INITIALIZING',neutralPayrollSource:source.id},
    });
  }
  if (!file.id || file.id===source.id || entries.some(function(e) {return e.id===file.id && e.start!==period.start;})) throw new Error('別期間のファイルを上書きしないため停止しました。');
  const ownedCopy = (file.appProperties || {}).neutralPayrollPeriod === key;
  payrollWriteRow_(registry,row,period,file.id,'INITIALIZING',source.id,'準備中');
  try {
    const book = SpreadsheetApp.openById(file.id);
    if (ownedCopy && (file.appProperties || {}).neutralPayrollState !== 'READY') {
      payrollResetCopy_(book,period,source);
    } else {
      // A manually prepared file is adopted without clearing any entries.
      payrollSummary_(book,period,source,false);
    }
    payrollShare_(file.id,source.id);
    payrollDrive_('files/'+encodeURIComponent(file.id)+'?fields=id','patch',{
      name:period.filename,
      appProperties:{neutralPayrollPeriod:key,neutralPayrollState:'READY',neutralPayrollSource:source.id},
    });
    payrollWriteRow_(registry,row,period,file.id,'READY',source.id,ownedCopy?'自動作成・初期化・共有完了':'既存ファイルを再利用（入力済みデータを保持）');
  } catch (error) {
    payrollWriteRow_(registry,row,period,file.id,'ERROR',source.id,String(error.message || error).slice(0,500));
    throw error;
  }
}

function payrollSummary_(book,period,source,isCopy) {
  let sheet = book.getSheetByName(period.label);
  if (!sheet) {
    const candidates = book.getSheets().filter(function(s) {
      const top = String(s.getRange('A1').getValue());
      const legacy=period.start.slice(0,4)+'年'+Number(period.start.slice(5,7))+'-'+Number(period.end.slice(5,7))+'月';
      return isCopy ? s.getName()===source.label : top.indexOf(period.label)===0 || top.indexOf(legacy)===0;
    });
    if (candidates.length!==1) throw new Error('対象期間の集計タブを特定できません: '+period.label);
    sheet=candidates[0];sheet.setName(period.label);
  }
  const header=sheet.getRange('C2:D2').getDisplayValues()[0];
  if (header[0]!=='時間内(h)' || header[1]!=='時間外(h)') throw new Error('給与サマリーの見出しが一致しません。');
  sheet.getRange('A1').setValue(period.label+' 給与計算サマリー');
  return sheet;
}

function payrollResetCopy_(book,period,source) {
  const summary=payrollSummary_(book,period,source,true);
  // Only this new, unregistered copy is reset. Masters, formulas and formats remain.
  const lastRow=Math.min(summary.getLastRow(),200);
  if (lastRow>=4) {
    const data=summary.getRange(4,1,lastRow-3,19).getValues();
    const formulas=summary.getRange(4,1,lastRow-3,19).getFormulas();
    data.forEach(function(row,r) {
      if (!row[0] || !row[1]) return;
      const values=row.slice(2).map(function(value,c) {
        return formulas[r][c+2] || (typeof value==='number'?0:value);
      });
      summary.getRange(r+4,3,1,17).setValues([values]);
    });
  }
  book.getSheets().forEach(function(sheet) {
    if (sheet.getName()===PAYROLL_AUTOMATION.tab) {sheet.hideSheet();return;}
    const header=sheet.getRange('A2:D2').getDisplayValues()[0];
    if (header[0]!=='日付' || !/出社/.test(header[1]) || !/退社/.test(header[3])) return;
    const data=sheet.getRange('A3:J33').getValues(), formulas=sheet.getRange('A3:J33').getFormulas();
    sheet.getRange('A3:J33').setValues(data.map(function(row,r) {return row.map(function(_,c) {return formulas[r][c] || '';});}));
    const totals=sheet.getRange('I34:J34').getFormulas()[0];
    sheet.getRange('I34:J34').setValues([[totals[0] || 0,totals[1] || 0]]);
    const commute=sheet.getRange('K3:K34'), v=commute.getValues(), f=commute.getFormulas();
    commute.setValues(v.map(function(row,r) {return [f[r][0] || (typeof row[0]==='number'?0:row[0])];}));
  });
  const top=summary.getRange(1,1,2,Math.min(summary.getLastColumn(),26));
  const values=top.getValues(), formulas=top.getFormulas();
  values.forEach(function(row,r) {row.forEach(function(value,c) {
    if (formulas[r][c]) {row[c]=formulas[r][c];return;}
    if (typeof value==='string') row[c]=value.replace(source.label,period.label);
    if (value instanceof Date) {
      const date=Utilities.formatDate(value,book.getSpreadsheetTimeZone(),'yyyy-MM-dd');
      if (date.slice(0,7)===source.end.slice(0,7)) row[c]=Utilities.parseDate(period.end.slice(0,7)+date.slice(7),book.getSpreadsheetTimeZone(),'yyyy-MM-dd');
    }
  });});
  top.setValues(values);
  SpreadsheetApp.flush();
}

function payrollShare_(id,sourceId) {
  const list=payrollDrive_('files/'+encodeURIComponent(sourceId)+'/permissions?fields=permissions(type,role,emailAddress)');
  const recipients=(list.permissions || []).filter(function(p) {return (p.type==='user' || p.type==='group') && p.emailAddress;});
  if (!recipients.some(function(p) {return p.emailAddress===PAYROLL_AUTOMATION.serviceAccountEmail;})) recipients.push({type:'user',role:'writer',emailAddress:PAYROLL_AUTOMATION.serviceAccountEmail});
  const existing=payrollDrive_('files/'+encodeURIComponent(id)+'/permissions?fields=permissions(type,role,emailAddress)').permissions || [];
  recipients.forEach(function(p) {
    const role=p.role==='owner'?'writer':p.role;
    const found=existing.find(function(e) {return e.type===p.type && e.emailAddress===p.emailAddress;});
    if (found) {
      if (role==='writer' && found.role!=='writer' && found.role!=='owner') throw new Error('既存の共有権限を確認してください: '+p.emailAddress);
      return;
    }
    payrollDrive_('files/'+encodeURIComponent(id)+'/permissions?sendNotificationEmail=false','post',{type:p.type,role:role,emailAddress:p.emailAddress});
  });
}
