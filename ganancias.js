(() => {
  const el = id => document.getElementById('ganancias-' + id);
  const money = new Intl.NumberFormat('es-VE', {minimumFractionDigits:2, maximumFractionDigits:2});
  const month = new Intl.DateTimeFormat('es-VE', {month:'long',year:'numeric',timeZone:'UTC'});
  const monthLabel = date => month.format(new Date(date + 'T00:00:00Z'));
  const text = (tag, value) => Object.assign(document.createElement(tag), {textContent:value});
  const asCents = amount => Math.round(Number(amount) * 100);
  const usd = cents => '$\u00a0' + money.format(cents / 100);

  let version = 0, activeKey = null, rows = new Map(), investments = new Map(), saving = false;

  function setAmount(cell, amount, signed = false) {
    cell.textContent = usd(amount);
    if (signed && amount !== 0) cell.classList.add(amount > 0 ? 'ganancias-positivo' : 'ganancias-negativo');
  }

  function draw() {
    const body = el('filas');
    body.replaceChildren();
    let production = 0, expenses = 0, investmentTotal = 0, missing = 0;
    const ordered = [...rows.values()].sort((a,b) => Number(a.general) - Number(b.general));
    for (const row of ordered) {
      const line = body.insertRow();
      const investment = investments.get(row.key);
      production += row.production;
      expenses += row.expenses;
      if (investment) investmentTotal += asCents(investment.monto);
      if (row.investable && !investment) missing++;
      const button = text('button', row.name);
      button.type = 'button';
      button.className = 'ganancias-unidad';
      button.setAttribute('aria-expanded', String(activeKey === row.key));
      button.setAttribute('aria-controls','ganancias-detalle');
      button.onclick = () => {
        if (saving) return;
        activeKey = activeKey === row.key ? null : row.key;
        draw();
        if (activeKey) el('detalle').scrollIntoView({block:'nearest'});
        else body.querySelectorAll('button')[ordered.indexOf(row)]?.focus();
      };
      line.insertCell().append(button);
      setAmount(line.insertCell(), row.production);
      setAmount(line.insertCell(), row.expenses);
      const cost = line.insertCell(), net = line.insertCell();
      if (investment) setAmount(cost, asCents(investment.monto));
      else cost.textContent = row.investable ? 'Sin registrar' : '—';
      if (row.investable && !investment) net.textContent = '—';
      else setAmount(net, row.production - row.expenses - asCents(investment?.monto ?? 0), true);
    }
    const total = document.createElement('tr');
    const label = text('th','Total del informe');
    label.scope = 'row';
    total.append(label);
    setAmount(total.insertCell(), production);
    setAmount(total.insertCell(), expenses);
    setAmount(total.insertCell(), investmentTotal);
    const net = total.insertCell();
    if (missing) net.textContent = 'Pendiente';
    else setAmount(net, production - expenses - investmentTotal, true);
    el('total').replaceChildren(total);
    drawDetail(rows.get(activeKey));
  }

  function drawDetail(row) {
    const panel = el('detalle');
    panel.replaceChildren();
    panel.hidden = !row;
    if (!row) return;
    const investment = investments.get(row.key);
    const net = row.production - row.expenses;
    panel.append(text('h3',row.name),text('p','Resultado operativo · ' + usd(net)));
    if (investment) {
      const recovered = net - asCents(investment.monto);
      panel.append(text('p', recovered < 0 ? 'Por recuperar · ' + usd(-recovered) : 'Inversión recuperada · Saldo a favor ' + usd(recovered)));
    }
    if (row.investable) {
      const form = document.createElement('form');
      const label = text('label','Inversión inicial en USD');
      const amount = document.createElement('input');
      amount.type = 'text';
      amount.inputMode = 'decimal';
      amount.required = true;
      amount.value = investment ? Number(investment.monto).toFixed(2).replace('.',',') : '';
      label.append(amount);
      const button = text('button', investment ? 'Actualizar inversión' : 'Guardar inversión');
      button.type = 'submit';
      const status = text('p','');
      status.setAttribute('role','status');
      form.append(label,button,status);
      form.onsubmit = async event => {
        event.preventDefault();
        const session = bossSession;
        if (session?.usuario !== 'Admin' || saving) return;
        const input = amount.value.trim();
        const value = /^\d+(?:[.,]\d{1,2})?$/.test(input) ? Number(input.replace(',','.')) : NaN;
        if (!(value >= 0 && value < 1e12)) {
          status.textContent = 'Ingresa el importe sin separador de miles y con hasta dos decimales.';
          return;
        }
        const currentVersion = version;
        saving = button.disabled = amount.disabled = true;
        status.textContent = 'Guardando…';
        try {
          const {inversion} = await requestProduction(session,{accion:'ganancias_inversion',equipo:row.key,monto:value,revision:investment?.revision ?? 0});
          if (bossSession !== session || currentVersion !== version) return;
          investments.set(row.key,inversion);
          draw();
          el('estado').textContent = 'Inversión guardada.';
        } catch(error) {
          if (bossSession === session && currentVersion === version) status.textContent = error.message;
        } finally {
          saving = button.disabled = amount.disabled = false;
        }
      };
      panel.append(form);
    }

    const table = document.createElement('table');
    table.className = 'ganancias-tabla';
    table.createCaption().textContent = 'Desglose mensual · USD';
    const header = table.createTHead().insertRow();
    for (const name of ['Mes','Producción','Gastos','Resultado']) {
      const cell = text('th',name);
      cell.scope = 'col';
      header.append(cell);
    }
    const body = table.createTBody();
    for (const item of row.months) {
      const line = body.insertRow();
      line.insertCell().textContent = monthLabel(item.month);
      setAmount(line.insertCell(), item.production);
      setAmount(line.insertCell(), item.expenses);
      setAmount(line.insertCell(), item.production - item.expenses, true);
    }
    panel.append(table);
  }

  window.abrirGanancias = async () => {
    const session = bossSession;
    if (session?.usuario !== 'Admin' || saving) return false;
    const seq = ++version;
    el('informe').hidden = true;
    el('periodo').textContent = '';
    el('estado').textContent = 'Consultando producción y gastos acumulados…';

    try {
      let page = await requestProduction(session,{accion:'ganancias_resumen'});
      const {primero,actual,inversiones} = page;
      const nextRows = new Map();
      let incomplete = false;
      for (;;) {
        if (seq !== version || session !== bossSession) return false;
        for (const item of page.meses) {
          const [, hasta] = window.bossGastos.periodo(item.mes,'Mensual');
          const report = window.calcularFilasBalance({...item.produccion,empujes:item.empujes},item.nomina,null,hasta);
          incomplete ||= report.incomplete;
          for (const [key,entry] of report.rows) {
            if (key === 'destino:payloader 950') continue;
            const row = nextRows.get(key) ?? {
              key,name:entry.nombre,production:0,expenses:0,months:[],general:!!entry.general,
              investable:!!entry.equipo || /^acarreo:[A-Za-z0-9-]{1,12}$/.test(key),
            };
            row.production += entry.monto;
            row.expenses += entry.costo;
            row.months.push({month:item.mes,production:entry.monto,expenses:entry.costo});
            nextRows.set(key,row);
          }
        }
        if (!page.siguiente) break;
        page = await requestProduction(session,{accion:'ganancias_resumen',mes:page.siguiente});
      }

      rows = nextRows;
      investments = new Map(inversiones.map(item => [item.equipo,item]));
      el('periodo').textContent = primero === actual ? monthLabel(actual) : monthLabel(primero) + ' a ' + monthLabel(actual);
      draw();
      el('informe').hidden = false;
      el('estado').textContent = incomplete ? 'Hay montos de nómina pendientes de definir.' : '';
      return true;
    } catch(error) {
      if (seq === version && session === bossSession) el('estado').textContent = error.message;
      return false;
    }
  };

  window.resetGanancias = () => {
    version++;
    activeKey = null;
    rows.clear();
    investments.clear();
    el('tab').hidden = el('informe').hidden = el('detalle').hidden = true;
    for (const key of ['filas','total','detalle','periodo','estado']) el(key).replaceChildren();
    const section = document.getElementById('ganancias');
    if (section.classList.contains('show')) {
      section.classList.remove('show');
      el('tab').classList.remove('active');
      document.getElementById('tablero').classList.add('show');
      document.querySelector('[data-tab="tablero"]').classList.add('active');
    }
  };
})();
