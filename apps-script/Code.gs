/**
 * Live historical-data viewer (read only). Deploy as USER ACCESSING the web app.
 * Set script property GRAPHICS_SHEET_ID in Project Settings; never commit its value.
 * The spreadsheet must have restricted sharing. Users need individual read access.
 *
 * PRESERVED CHECKPOINT — Task B, 1 Dec 2026.
 * The historical viewer below is copied verbatim from main (33 lines) and
 * must not be edited except for the single ?view=app branch marked below.
 * It is read-only: no writes, no doPost, no ContentService.
 * Production entry point: doGet(e) in THIS file is the only doGet in the
 * project. When ?view=app is present it serves apps-script/Index.html
 * (after the same identity check, plus requireAuthorisedUser_() in Auth.gs);
 * otherwise it serves the historical table below. All production data goes
 * through google.script.run server functions in Settings.gs / Tasks.gs etc.,
 * never through a second doGet and never through client-supplied email.
 * No spreadsheet ID, email, password or token is hardcoded in this file.
 *
 * FIX 1 Dec 2026 (Version 5): include() is defined HERE in Code.gs as well
 * as in Settings.gs — the ?view=app template failed in Version 4 with
 * 'include is not defined', meaning the Settings.gs copy in the editor did
 * not expose it. Defining it here guarantees template evaluation works.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function doGet(e) {
  try {
    const email = Session.getActiveUser().getEmail();
    const effective = Session.getEffectiveUser().getEmail();
    if (!email || !effective || email.toLowerCase() !== effective.toLowerCase()) throw new Error('Identity unavailable.');
    // --- Task B branch only: serve the production app shell. ---
    // Authorisation is enforced server-side in Auth.gs; the client never
    // decides who is signed in. Historical view below is unchanged.
    if (e && e.parameter && e.parameter.view === 'app') {
      requireAuthorisedUser_(); // throws for unknown / disabled / unauthorised accounts
      return HtmlService.createTemplateFromFile('Index')
        .evaluate()
        .setTitle('Graphics Workspace')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
    }
    const id = PropertiesService.getScriptProperties().getProperty('GRAPHICS_SHEET_ID');
    if (!id) throw new Error('Setup required.');
    const book = SpreadsheetApp.openById(id);
    const sheet = book.getSheetByName('Daily Task');
    if (!sheet) throw new Error('Expected tab missing.');
    const headings = ['T','TASK','INSTRUCTION','ASSIGN BY','DEPARTMENT','PRIORITY','DESIGNER','STATUS','OPEN DATE','CLOSE DATE','DESIGNER COMMENT'];
    const end = sheet.getLastRow();
    const values = sheet.getRange(1,1,Math.max(end,1),11).getDisplayValues();
    if (headings.some((h,i)=>h!==String(values[0][i]).trim())) throw new Error('Unexpected column layout.');
    const data = values.slice(1).filter(r=>r[0].trim()&&r[1].trim());
    const safe = x=>String(x==null?'':x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const counts = data.reduce((a,r)=>{const s=r[7]||'Blank';a[s]=(a[s]||0)+1;return a;},Object.create(null));
    const header = headings.map(h=>'<th>'+safe(h)+'</th>').join('');
    const rows = data.map(r=>'<tr>'+r.map(c=>'<td>'+safe(c)+'</td>').join('')+'</tr>').join('');
    const cards = [['All tasks',data.length],['Complete',counts.COMPLETE||0],['In process',counts['IN PROCESS']||0],['Skipped',counts.SKIPPED||0]].map(x=>'<div class="card"><small>'+x[0]+'</small><strong>'+x[1]+'</strong></div>').join('');
    const slot = book.getSheetByName('Slot');
    const plan = slot ? slot.getRange(1,1,Math.max(2,slot.getLastRow()),Math.min(35,slot.getLastColumn())).getDisplayValues() : [];
    const planRows = plan.filter(r=>r.some(c=>c.trim())).map(r=>'<tr>'+r.map(c=>'<td>'+safe(c)+'</td>').join('')+'</tr>').join('');
    return HtmlService.createHtmlOutput('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f5f7fb;color:#18273c;font:14px system-ui,sans-serif}header{background:#172b42;color:white;padding:20px 30px}main{padding:24px}h1{margin:0}small{color:#64748b}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0}.card,section{background:white;border:1px solid #dde4ed;border-radius:12px;padding:16px}.card strong{display:block;font-size:28px;margin-top:8px}section{margin-top:16px}.toolbar{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px}button,input,select{font:inherit;padding:10px;border:1px solid #cfd8e3;border-radius:7px;background:white}button{cursor:pointer}.scroll{max-height:68vh;overflow:auto}table{border-collapse:collapse;width:100%;min-width:1000px}td,th{padding:10px;border-bottom:1px solid #e6ebf1;text-align:left;vertical-align:top;min-width:90px;white-space:pre-wrap;overflow-wrap:anywhere}th{position:sticky;top:0;background:#edf1f6}td:nth-child(2),td:nth-child(3){min-width:240px;max-width:420px}footer{padding:12px;color:#64748b}@media(max-width:700px){.cards{grid-template-columns:repeat(2,1fr)}main{padding:12px}}</style></head><body><header><h1>Graphics Workspace</h1><p>Historical records · authenticated read-only view</p></header><main><p>Signed in as '+safe(email)+' · Source: '+safe(book.getName())+'</p><p>Live sheet read at '+safe(Utilities.formatDate(new Date(),"Asia/Karachi","dd MMM yyyy HH:mm:ss"))+' PKT. Refresh browser for current data. Source errors are preserved.</p><div class="cards">'+cards+'</div><div class="toolbar"><button onclick="show(0)">Daily tasks</button><button onclick="show(1)">Original slots</button></div><section id="tasks"><div class="toolbar"><input id="q" placeholder="Search task, ID, website or designer" aria-label="Search tasks"><select id="status" aria-label="Status"><option value="">All statuses</option>'+Object.keys(counts).map(s=>'<option>'+safe(s)+'</option>').join('')+'</select><span id="result"></span></div><div class="scroll"><table><thead><tr>'+header+'</tr></thead><tbody id="rows">'+rows+'</tbody></table></div></section><section id="slots" hidden><h2>Original slot data (unchanged)</h2><div class="scroll"><table>'+planRows+'</table></div></section></main><footer>Read-only migration checkpoint. Editing, notification delivery, roles and backup automation are not enabled in this view.</footer><script>const q=document.getElementById("q"),s=document.getElementById("status"),rs=[...document.querySelectorAll("#rows tr")];function filter(){let n=0;for(const r of rs){const status=r.cells[7].textContent||"Blank";r.hidden=!(r.textContent.toLowerCase().includes(q.value.toLowerCase())&&(!s.value||s.value===status));if(!r.hidden)n++}document.getElementById("result").textContent=n+" records"}q.addEventListener("input",filter);s.addEventListener("change",filter);function show(i){document.getElementById("tasks").hidden=!!i;document.getElementById("slots").hidden=!i}filter();</script></body></html>').setTitle('Graphics Workspace');
  } catch (e) {
    return HtmlService.createHtmlOutput('<h2>Access unavailable</h2><p>Sign in using an authorised Google account. Ask the administrator to verify the spreadsheet sharing and deployment configuration.</p>').setTitle('Graphics Workspace');
  }
}
