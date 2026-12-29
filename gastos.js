(() => {
const by=id=>document.getElementById('gasto-'+id);
const fmt=n=>new Intl.NumberFormat('es-VE',{style:'currency',currency:'USD'}).format(n);
const dayLabel=new Intl.DateTimeFormat('es-VE',{day:'numeric',month:'short',timeZone:'UTC'});
const caracasDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Caracas'});
const todayInCaracas=()=>caracasDate.format(new Date());
function text(tag,value){
  const node=document.createElement(tag);
  node.textContent=value;
  return node;
}
let entries=[],version=0,pending=null,editing=null,saving=false;
let balance=null, paymentAttempt=null;
const form=by('form');
const vehiculos=['X1','Van transporte','Orinoco','Mitsubishi L200','Ambulancia JAC'];
const vehiculosPorNombre=new Map(vehiculos.map(nombre=>[nombre.toLowerCase(),nombre]));
vehiculosPorNombre.set('van trasporte','Van transporte');
for(const alias of ['l200','l-200','mitsubishi l-200','mitsubishi l 200'])
  vehiculosPorNombre.set(alias,'Mitsubishi L200');
const consumibles=['Aceites','Mangueras','Filtros'];
const partidas=['Nómina','Repuestos','Consumibles','Oficina','Comida','Operacionales','Vehículos'];

function vehiculo(destino){
  return vehiculosPorNombre.get(destino?.trim().replace(/\s+/g,' ').toLowerCase());
}
function normalizarDestino(destino){
  return vehiculo(destino) ?? normalizarEtiquetaUnidad(destino);
}
function partidaResumen(row){
  if(vehiculo(row[4]))return 'Vehículos';
  return consumibles.includes(row[3])?'Consumibles':row[3];
}
const montoTotal=rows=>rows.reduce((sum,row)=>sum+Math.round(row[2]*100),0)/100;
function bounds(date,mode){
  if(mode==='Día')return [date,date];
  const [year,month,day]=date.split('-').map(Number);
  const prefix=date.slice(0,8),last=new Date(year,month,0).getDate();
  if(mode==='Mensual')return [prefix+'01',prefix+last];
  return day<=15?[prefix+'01',prefix+'15']:[prefix+'16',prefix+last];
}
window.bossGastos = {periodo:bounds, normalizarDestino, vehiculo, renderExpenseDays};
function renderExpenseDays(parent,items,showCategory=false,highlightAdmin=false){
  if(!items.length){
    parent.append(text('small','Sin gastos en este período.'));
    return;
  }
  const byDay=new Map();
  for(const item of items){
    const day=item[0];
    if(!byDay.has(day))byDay.set(day,[]);
    byDay.get(day).push(item);
  }
  const days=[...byDay.keys()].sort((a,b)=>b.localeCompare(a));
  const list=document.createElement('div');
  list.className='gasto-dias';
  for(const day of days.slice(0,3))appendDay(list,day);
  const older=days.slice(3);
  if(older.length){
    const previous=document.createElement('details');
    previous.className='gasto-dias-anteriores';
    previous.append(text('summary','Ver '+older.length+(older.length===1?' día anterior':' días anteriores')));
    for(const day of older)appendDay(previous,day);
    list.append(previous);
  }
  parent.append(list);

  function appendDay(container,date){
    const expenses=byDay.get(date);
    const day=document.createElement('details');
    day.className='gasto-dia';
    const summary=document.createElement('summary'), label=document.createElement('span');
    label.append(
      text('strong',dayLabel.format(new Date(date+'T00:00:00Z'))),
      text('small',expenses.length+(expenses.length===1?' gasto':' gastos'))
    );
    summary.append(label,text('strong',fmt(montoTotal(expenses))));
    const lines=document.createElement('div');
    lines.className='gasto-dia-movimientos';
    for(const item of expenses){
      const [,concept,value,category,unit,payer]=item;
      const line=document.createElement('div'), description=document.createElement('div');
      line.className='gasto-dia-movimiento';
      description.append(text('span',concept));
      const paidByAdmin=highlightAdmin && payer==='Admin';
      const meta=[showCategory?category:unit,paidByAdmin?'':payer].filter(Boolean);
      if(meta.length)description.append(text('small',meta.join(' · ')));
      if(paidByAdmin){
        line.classList.add('gasto-pagado-admin');
        const badge=text('small','Pagado por Admin');
        badge.className='gasto-pagador-admin';
        description.append(badge);
      }
      if(highlightAdmin && bossSession?.usuario==='Admin' && item[7])description.append(editExpenseButton(item[7]));
      line.append(description,text('strong',fmt(value)));
      lines.append(line);
    }
    day.append(summary,lines);
    container.append(day);
  }
}
function draw(){
  const date=by('date').value;
  if(!date)return;
  const [start,end]=bounds(date,document.querySelector('input[name="gasto-periodo"]:checked').value);
  const rows=entries.filter(row=>row[0]>=start&&row[0]<=end);
  const display=date=>date.split('-').reverse().join('/');
  by('period').textContent=start===end?display(start):display(start)+' al '+display(end);
  by('total').textContent=fmt(montoTotal(rows));
  const root=by('groups');
  root.replaceChildren();

  function section(name){
    const card=document.createElement('div'), heading=document.createElement('h2');
    card.className='card';
    heading.textContent=name;
    card.append(heading);
    root.append(card);
    return card;
  }
  function group(parent,label,items){
    const group=document.createElement('details'), title=document.createElement('summary'), amount=document.createElement('b');
    amount.textContent=fmt(montoTotal(items));
    title.append(label,amount);
    group.append(title);
    parent.append(group);
    return group;
  }
  const categories=section('Resumen por partida');
  for(const name of partidas){
    const items=rows.filter(row=>partidaResumen(row)===name);
    const category=group(categories,name,items);
    if(name==='Vehículos'){
      category.classList.add('gasto-vehiculos');
      for(const name of vehiculos){
        const part=items.filter(row=>vehiculo(row[4])===name);
        renderExpenseDays(group(category,name,part),part,true);
      }
    }else if(name==='Consumibles'){
      for(const name of consumibles){
        const part=items.filter(row=>row[3]===name);
        renderExpenseDays(group(category,name,part),part);
      }
    }else{
      renderExpenseDays(category,items);
    }
  }
  const equipment=section('Por unidad o equipo');
  const assigned=rows.filter(row=>row[4] && row[4]!=='General' && !vehiculo(row[4]));
  const units=new Set([
    ...unidadesDesde(DEFAULT_E,end).map(unit=>etiquetaUnidad(unit.id,unit.name)),
    ...availabilityExtra.map(item=>item.nombre),
    ...assigned.map(row=>row[4]),
  ]);
  for(const unit of units){
    const items=assigned.filter(row=>row[4]===unit);
    renderExpenseDays(group(equipment,unit,items),items);
  }
  const general=rows.filter(row=>row[4]==='General');
  renderExpenseDays(group(section('Gastos generales'),'General',general),general);
}
function clearBalance(){
  balance=null;by('saldo').textContent='';by('mov').replaceChildren();by('reponer').hidden=true;
}
function outstanding(){return (Math.round(balance.pagado*100)-Math.round(balance.repuesto*100))/100;}
const expensesPaidByAdmin2=()=>entries.filter(row=>row[5]==='Admin2');
function replenishments(){
  return balance.movimientos.map(r=>({id:r.id,fecha:r.fecha,tipo:'Reposición',detalle:r.referencia,monto:r.monto}));
}
function movements(){
  const expenses=expensesPaidByAdmin2().map(r=>({fecha:r[0],tipo:'Pagado por Admin2',detalle:r[1],monto:r[2]}));
  return expenses.concat(replenishments()).sort((a,b)=>a.fecha.localeCompare(b.fecha));
}
function montoCorreccion(value){
  const texto=value.trim();
  return /^\d+(?:[.,]\d{1,2})?$/.test(texto)?Number(texto.replace(',','.')):NaN;
}
function editarReposicion(movimiento){
  const panel=document.createElement('details');
  const toggle=document.createElement('summary');
  toggle.textContent='Corregir reposición';
  const editor=document.createElement('form');
  editor.className='gasto-editar-reposicion';
  const etiquetaMonto=document.createElement('label'), monto=document.createElement('input');
  etiquetaMonto.textContent='Monto correcto en USD';
  monto.type='text';
  monto.inputMode='decimal';
  monto.required=true;
  monto.value=String(movimiento.monto);
  etiquetaMonto.append(monto);
  const etiquetaReferencia=document.createElement('label'), referencia=document.createElement('input');
  etiquetaReferencia.textContent='Referencia (opcional)';
  referencia.maxLength=160;
  referencia.value=movimiento.detalle;
  etiquetaReferencia.append(referencia);
  const guardar=document.createElement('button');
  guardar.type='submit';
  guardar.textContent='Guardar corrección';
  const estado=document.createElement('small');
  estado.setAttribute('role','status');
  editor.append(etiquetaMonto,etiquetaReferencia,guardar,estado);
  panel.append(toggle,editor);
  editor.onsubmit=async event=>{
    event.preventDefault();
    const session=bossSession;
    if(guardar.disabled||session?.usuario!=='Admin')return;
    const importe=montoCorreccion(monto.value);
    if(!(importe>0 && importe<1e12)){
      estado.textContent='Escribe el monto sin separador de miles. Usa coma o punto para hasta dos decimales.';
      monto.focus();
      return;
    }
    estado.textContent='';
    guardar.disabled=monto.disabled=referencia.disabled=true;
    try{
      await requestProduction(session,{
        accion:'gastos_corregir_reposicion',id:movimiento.id,monto:importe,referencia:referencia.value.trim(),
        montoAnterior:Number(movimiento.monto),referenciaAnterior:movimiento.detalle,
      });
      if(session!==bossSession)return;
      if(await load())by('status').textContent='Reposición corregida. '+by('status').textContent;
    }catch(error){
      if(session===bossSession)estado.textContent=error.message;
    }finally{
      guardar.disabled=monto.disabled=referencia.disabled=false;
    }
  };
  return panel;
}
function drawBalance(){
  const saldo=outstanding(), box=by('mov');
  const pendiente=document.createElement('strong');
  pendiente.className='gasto-saldo-pendiente';
  if(saldo>0)pendiente.classList.add('gasto-saldo-por-reponer');
  pendiente.textContent='Pendiente por reponer a Admin 2 · '+fmt(saldo);
  const totales=document.createElement('span');
  totales.textContent='Pagado por Admin2 · '+fmt(balance.pagado)+' | Repuesto · '+fmt(balance.repuesto)+(balance.pendientes?' · '+balance.pendientes+' gastos por identificar en total':'');
  by('saldo').replaceChildren(pendiente,totales);
  by('reponer').hidden=bossSession.usuario!=='Admin' || saldo<=0;
  const f=by('pago').elements;
  if(!f.dia.value)f.dia.value=todayInCaracas();
  mostrarMontoReposicion();
  box.replaceChildren();
  const payments=replenishments().sort((a,b)=>b.fecha.localeCompare(a.fecha));
  if(!payments.length)box.append(text('small','Sin reposiciones en este período.'));
  for(const payment of payments){
    const line=text('div',[payment.fecha,payment.tipo,payment.detalle,fmt(payment.monto)].filter(Boolean).join(' · '));
    line.className='gasto-mov-reposicion';
    if(bossSession.usuario==='Admin' && payment.id)line.append(editarReposicion(payment));
    box.append(line);
  }
  box.append(text('h3','Gastos por día'));
  renderExpenseDays(box,entries.filter(row=>row[5]==='Admin' || row[5]==='Admin2'),false,true);
  for(const r of entries.filter(row=>row[5]==='Por identificar')){
    const line=document.createElement('p'), select=document.createElement('select'), btn=document.createElement('button');
    line.textContent=[r[0],r[1],r[4],fmt(r[2])].join(' · ');
    select.add(new Option('Selecciona quién pagó',''));for(const actor of ['Admin','Admin2'])select.add(new Option(actor,actor));
    btn.type='button';btn.textContent='Guardar pagador';btn.onclick=async()=>{
      if(!select.value)return;
      const session=bossSession;btn.disabled=true;
      try{await requestProduction(session,{accion:'gastos_identificar',id:r[6],pagador:select.value});if(session===bossSession)await load();}
      catch(e){if(session===bossSession)by('status').textContent=e.message;}finally{btn.disabled=false;}
    };
    line.append(select,btn);
    if(bossSession.usuario==='Admin')line.append(editExpenseButton(r[7]));
    box.append(line);
  }
}
function mostrarMontoReposicion(){
  const input=by('pago').elements.monto, prev=by('monto-previo');
  const amount=montoCorreccion(input.value);
  const ayuda='Escribe el monto sin separador de miles. Ejemplo: 1420 o 1420,50.';
  let estado='ayuda', mensaje=ayuda;
  if(input.value.trim()){
    if(!(amount>0 && amount<1e12)){
      estado='error';mensaje='Monto inválido. '+ayuda;
    }else if(!balance){
      mensaje='Espera a que cargue el saldo pendiente.';
    }else if(amount>outstanding()){
      estado='error';mensaje='Monto ingresado · '+fmt(amount)+'. Supera el saldo pendiente.';
    }else{
      estado='listo';mensaje='Monto a registrar · '+fmt(amount);
    }
  }
  prev.dataset.estado=estado;
  prev.textContent=mensaje;
  input.setAttribute('aria-invalid',String(estado==='error'));
  return estado==='listo'?amount:null;
}
by('pago').elements.monto.oninput=mostrarMontoReposicion;
by('pago').onsubmit=async event=>{
  event.preventDefault();
  const session=bossSession,f=event.target,btn=f.querySelector('button');
  if(btn.disabled||session?.usuario!=='Admin')return;
  const amount=mostrarMontoReposicion();
  if(amount===null){f.elements.monto.focus();return;}
  const body={fecha:f.elements.dia.value,monto:amount,referencia:f.elements.ref.value.trim()};
  const key=JSON.stringify(body);
  if(paymentAttempt?.key!==key)paymentAttempt={key,id:crypto.randomUUID()};
  btn.disabled=true;
  try{
    await requestProduction(session,{accion:'gastos_reponer',id:paymentAttempt.id,...body});
    if(session!==bossSession)return;
    paymentAttempt=null;f.reset();mostrarMontoReposicion();by('reponer').open=false;
    if(await load())by('status').textContent='Reposición guardada. '+by('status').textContent;
  }catch(e){if(session===bossSession)by('status').textContent=e.message;}finally{btn.disabled=false;}
};
function exportExpenses(){
  const date=by('date');
  if(!date.reportValidity())return;
  const mode=document.querySelector('input[name="gasto-periodo"]:checked').value;
  const [start,end]=bounds(date.value,mode);
  const rows=entries.filter(([day])=>day>=start&&day<=end).sort((a,b)=>a[0].localeCompare(b[0]));
  const summary=[['Partida','Monto (USD)','Desde','Hasta']];
  for(const name of partidas)
    summary.push([name,montoTotal(rows.filter(row=>partidaResumen(row)===name)),start,end]);
  summary.push(['Total del período',montoTotal(rows),start,end]);
  const detail=[['Fecha','Partida','Tipo de consumible','Concepto','Unidad o destino','Monto (USD)','Pagador','Subpartida','Partida registrada']];
  for(const row of rows){
    const consumable=consumibles.includes(row[3])?row[3]:'';
    detail.push([row[0],partidaResumen(row),consumable,row[1],row[4]||'Nómina',row[2],row[5]||'',vehiculo(row[4])||consumable,row[3]]);
  }
  const destinations=[['Unidad o destino','Monto (USD)']];
  for(const name of new Set(rows.map(r=>r[4]||'Nómina'))){
    const items=rows.filter(row=>(row[4]||'Nómina')===name);
    if(items.length)destinations.push([name,montoTotal(items)]);
  }
  const ledger=[['Concepto acumulado','USD'],['Pagado por Admin2',balance.pagado],['Repuesto por Admin',balance.repuesto],['Pendiente',outstanding()],[],['Fecha','Movimiento del período','Referencia o concepto','Monto (USD)']];
  for(const m of movements())ledger.push([m.fecha,m.tipo,m.detalle,m.monto]);
  const blob=xlsx([{name:'Resumen',rows:summary},{name:'Detalle',rows:detail},{name:'Por destino',rows:destinations},{name:'Reposiciones',rows:ledger}]);
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download='BossMetal_Gastos_'+start+'_'+end+'.xlsx';
  document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
by('exportar').onclick=exportExpenses;
window.resetGastos=()=>{
  clearBalance();by('pago').reset();mostrarMontoReposicion();by('reponer').open=false;paymentAttempt=null;
  version++;entries=[];closeExpenseForm();
  by('groups').replaceChildren();by('total').textContent='';by('period').textContent='';
  by('status').textContent='';by('date').value='';by('dia').checked=true;$('gastos-tab').hidden=true;
};
async function load(){
  const session=bossSession,seq=++version;
  if(!isBossAdmin(session))return false;
  if(!by('date').value)by('date').value=todayInCaracas();
  const date=by('date').value,mode=document.querySelector('input[name="gasto-periodo"]:checked').value;
  const [desde,hasta]=bounds(date,mode);
  clearBalance();by('exportar').disabled=true;by('status').textContent='Consultando gastos y nómina…';
  by('groups').replaceChildren();by('period').textContent='';by('total').textContent='…';
  const selector=by('destinos'), previous=selector.value;
  const destinos=new Set(['General',...E.map(e=>etiquetaUnidad(e.id,e.name)),...availabilityExtra.map(e=>normalizarDestino(e.nombre)),...vehiculos]);
  selector.replaceChildren(...Array.from(destinos,n=>new Option(n,n)),new Option('Otro vehículo o equipo…','__otro'));
  if(previous && (destinos.has(previous)||previous==='__otro'))selector.value=previous;
  mostrarOtro();
  try{
    const dates=[desde];
    if(desde.slice(-2)<='15' && hasta.slice(-2)>'15')dates.push(desde.slice(0,8)+'16');
    const reports=await Promise.all(dates.map(fecha=>requestProduction(session,{accion:'nomina_resumen',fecha})));
    const {saldo}=await requestProduction(session,{accion:'gastos_saldo',desde,hasta});
    const rows=[];let offset=0;
    for(;;){
      const {gastos}=await requestProduction(session,{accion:'gastos_listar',desde,hasta,offset});
      for(const g of gastos)rows.push([g.fecha,g.concepto,Number(g.monto),g.partida,normalizarDestino(g.destino),g.pagador||'Por identificar',g.id,g]);
      if(gastos.length<500)break;
      offset+=gastos.length;
    }
    let incomplete=false;
    for(const report of reports){
      const day=mode==='Día'?date:null;
      for(const row of window.filasNominaParaGastos(report,day)){
        if(row.pending)incomplete=true;
        if(row.pay)rows.push([row.fixed?report.hasta:(day||report.desde),nombrePuesto(row.w.nombre)+(day?'':' · '+report.desde+' al '+report.hasta),row.pay,'Nómina','']);
      }
    }
    if(seq!==version || session!==bossSession)return false;
    entries=rows;balance=saldo;draw();drawBalance();by('status').textContent=incomplete?'Nómina con montos pendientes de definir.':'';
    by('exportar').disabled=false;return true;
  }catch(error){if(seq===version)by('status').textContent=error.message;return false;}
}
window.abrirGastos=()=>{
  by('dia').checked=true;
  by('date').value=todayInCaracas();
  return load();
};
window.actualizarGastos=load;
by('date').onchange=by('mode').onchange=load;
function mostrarOtro(){
  const otro=form.elements.unit.value==='__otro';
  by('otro-label').hidden=!otro;
  form.elements.otro.required=otro;
}
form.elements.unit.onchange=mostrarOtro;
function closeExpenseForm(){
  editing=null;
  pending=null;
  form.reset();
  form.hidden=true;
  by('form-status').textContent='';
}
function editExpenseButton(expense){
  const button=text('button','Editar gasto');
  button.type='button';
  button.className='secondary gasto-editar';
  button.onclick=()=>{
    if(saving || bossSession?.usuario!=='Admin')return;
    if(!form.hidden){form.scrollIntoView();return;}
    openExpenseForm(expense);
  };
  return button;
}
function openExpenseForm(expense=null){
  editing=expense;
  const f=form.elements;
  by('form-title').textContent=expense?'Editar gasto':'Registrar gasto';
  by('submit').textContent=expense?'Guardar cambios':'Guardar gasto';
  const unidentified=expense && expense.pagador==null;
  f.pagador.options[0].hidden=!unidentified;
  f.pagador.required=!unidentified;
  f.pagador.value=expense?(expense.pagador??''):bossSession.usuario;
  f.day.value=expense?.fecha??todayInCaracas();
  f.concept.value=expense?.concepto??'';
  f.amount.value=expense?.monto??'';
  f.cat.value=expense?.partida??'Repuestos';
  const destination=expense?.destino??'General';
  f.unit.value=destination;
  if(!f.unit.value){
    f.unit.value='__otro';
    f.otro.value=destination;
  }
  mostrarOtro();
  form.hidden=false;
  form.scrollIntoView();
  f.concept.focus({preventScroll:true});
}
by('add').onclick=()=>{
  if(form.hidden && !saving && isBossAdmin(bossSession))openExpenseForm();
  else if(!form.hidden)form.scrollIntoView();
};
by('cancel').onclick=()=>{if(!saving)closeExpenseForm();};
form.onsubmit=async event=>{
  event.preventDefault();if(saving || !isBossAdmin(bossSession))return;
  const session=bossSession,f=form.elements;
  const original=editing;
  if(original && session.usuario!=='Admin')return;
  const selectedDestination=(f.unit.value==='__otro'?f.otro.value:f.unit.value).trim();
  const data={pagador:f.pagador.value||null,fecha:f.day.value,concepto:f.concept.value.trim(),monto:Number(f.amount.value),partida:f.cat.value,destino:selectedDestination===original?.destino?original.destino:normalizarDestino(selectedDestination)};
  const key=JSON.stringify(data);
  if(!original && (!pending || key!==pending.key))pending={key,id:crypto.randomUUID()};
  const request=original
    ? {accion:'gastos_editar',id:original.id,...data,anterior:{
        fecha:original.fecha,concepto:original.concepto,monto:Number(original.monto),
        partida:original.partida,destino:original.destino,pagador:original.pagador,
      }}
    : {accion:'gastos_guardar',id:pending.id,...data};
  by('form-status').textContent='Guardando…';
  saving=true;const controls=[...form.elements];controls.forEach(c=>c.disabled=true);
  try{
    await requestProduction(session,request);
    if(bossSession!==session)return;
    closeExpenseForm();by('date').value=data.fecha;
    if(await load())by('status').textContent=(original?'Gasto actualizado. ':'Gasto guardado. ')+by('status').textContent;
  }catch(error){if(bossSession===session)by('form-status').textContent=error.message;}
  finally{saving=false;controls.forEach(c=>c.disabled=false);}
};
})();
