(() => {
  const el = id => document.getElementById('balance-' + id);
  const currency = new Intl.NumberFormat('es-VE', {style:'currency', currency:'USD'});
  const number = new Intl.NumberFormat('es-VE', {maximumFractionDigits:2});
  const tableAmount = new Intl.NumberFormat('es-VE', {minimumFractionDigits:2, maximumFractionDigits:2});
  const cents = value => Math.round(Number(value) * 100);
  function allocate(total, weights) {
    const scale = weights.reduce((sum, weight) => sum + weight, 0);
    const remainder = total % scale;
    const shares = weights.map((weight, index) => ({
      index,
      amount: Math.floor(total / scale) * weight + Math.floor(remainder * weight / scale),
      fraction: remainder * weight % scale,
    }));
    const difference = total - shares.reduce((sum, share) => sum + share.amount, 0);
    const byFraction = [...shares].sort((a,b) => b.fraction - a.fraction || a.index - b.index);
    for (const share of byFraction.slice(0, difference)) share.amount++;
    return shares.map(share => share.amount);
  }
  const money = value => currency.format(value / 100);
  const dateLabel = date => date.split('-').reverse().join('/');
  const todayCaracas = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Caracas'}).format(new Date());
  const normalize = value => value.trim().replace(/\s+/g, ' ').toLowerCase();
  const text = (tag, value) => Object.assign(document.createElement(tag), {textContent:value});
  const form = el('form');
  let sequence = 0, attempt = null, editingJob = null, saving = false;

  function buildRows(data, payroll, day, hasta) {
    const rows = new Map();
    const general = {nombre:'Gastos generales', gastos:[], monto:0, general:true};
    function add(key, nombre, extra = {}) {
      const row = {nombre, gastos:[], monto:0, ...extra};
      rows.set(key, row);
      return row;
    }
    const units = new Map(unidadesDesde([...DEFAULT_E, ...E], hasta).map(unit => [String(unit.id), unit.name]));
    for (const [id, name] of units) add('acarreo:' + id, etiquetaUnidad(id,name), {acarreo:true});
    for (const item of data.acarreo) {
      const key = 'acarreo:' + item.unidad;
      const row = rows.get(key) ?? add(key, etiquetaUnidad(item.unidad,item.equipo), {acarreo:true});
      row.toneladas = Number(item.toneladas);
      row.viajes = Number(item.viajes);
      row.monto = cents(item.monto);
    }
    const equipment = new Map();
    const equipmentRows = availabilityExtra.map(item => {
      const row = add(item.clave, item.nombre, {equipo:item.clave, trabajos:[], empujes:[]});
      equipment.set(normalize(item.nombre), row);
      return row;
    });
    for (const item of data.trabajos) {
      const row = rows.get(item.equipo);
      row.trabajos.push(item);
      row.monto += cents(item.monto);
    }
    function assigned(name, normalized) {
      if (!normalized || normalized === 'general') return general;
      const unit = idUnidadEnEtiqueta(name);
      const key = unit ? 'acarreo:' + unit : 'destino:' + normalized;
      return equipment.get(normalized) ?? rows.get(key) ?? add(key, name, {acarreo:!!unit});
    }
    for (const expense of data.gastos) {
      const name = window.bossGastos.normalizarDestino(expense.destino ?? '').trim();
      const normalized = normalize(name);
      const vehicle = window.bossGastos.vehiculo(name);
      if (vehicle) general.gastos.push({...expense, vehiculo:vehicle});
      else assigned(name, normalized).gastos.push(expense);
    }
    let incomplete = false;
    for (const report of payroll) {
      for (const line of window.filasNominaParaGastos(report, day)) {
        if (line.pending) incomplete = true;
        if (line.fixed) {
          if (line.pay) general.gastos.push({
            fecha:report.hasta, concepto:line.w.nombre, monto:line.pay, partida:'Nómina fija',
          });
          continue;
        }
        const puesto = normalize(line.w.nombre);
        const unidadChofer = line.w.cargo === 'Chofer' ? /^chofer unidad ([a-z0-9-]+)$/.exec(puesto)?.[1] : undefined;
        const equipoHabitual = line.w.cargo === 'Operador' && puesto.startsWith('operador ') ? puesto.slice(9) : '';
        for (const shift of line.rows) {
          if (!Number(shift.monto)) continue;
          const nombreEquipo = normalize(shift.equipo ?? '') || equipoHabitual;
          const id = unidadChofer ?? idUnidadEnEtiqueta(shift.equipo);
          const unidad = id ? rows.get('acarreo:' + id) : undefined;
          const asignado = shift.equipo ? undefined : rows.get(line.w.asignacion);
          const destino = unidad ?? equipment.get(nombreEquipo) ?? rows.get('destino:' + nombreEquipo) ?? asignado ?? general;
          destino.gastos.push({fecha:shift.fecha, concepto:nombrePuesto(line.w.nombre) + ' · ' + shift.turno, monto:shift.monto, partida:'Nómina'});
        }
      }
    }
    for (const item of data.empujes ?? []) {
      const weights = item.reparto ?? equipmentRows.map(() => 1);
      const amounts = allocate(cents(item.monto), weights);
      const tonnes = allocate(cents(item.toneladas), weights);
      equipmentRows.forEach((row, index) => {
        if (weights[index] === 0) return;
        row.monto += amounts[index];
        row.centitoneladas = (row.centitoneladas ?? 0) + tonnes[index];
        row.empujes.push({...item, monto:amounts[index] / 100, toneladas:tonnes[index] / 100});
      });
    }
    rows.set('general', general);
    for (const row of rows.values()) {
      row.gastos.sort((a,b) => a.fecha.localeCompare(b.fecha));
      row.costo = row.gastos.reduce((sum, expense) => sum + cents(expense.monto), 0);
    }
    return {rows, incomplete};
  }

  window.calcularFilasBalance = buildRows;

  function startEntry(row, job = null) {
    if (saving) return;
    attempt = null;
    editingJob = job;
    form.reset();
    form.elements.equipo.value = row.equipo;
    form.elements.fecha.value = job?.fecha ?? el('fecha').value;
    if (job) {
      form.elements.monto.value = Number(job.monto).toFixed(2).replace('.', ',');
      form.elements.concepto.value = job.concepto;
    }
    el('equipo').textContent = row.nombre;
    el('form-titulo').textContent = job ? 'Editar producción' : 'Registrar producción';
    el('form-estado').textContent = '';
    form.hidden = false;
    if (job) form.scrollIntoView({block:'nearest'});
    form.elements.monto.focus();
  }

  function detail(row, rate) {
    const root = document.createElement('div');
    root.className = 'balance-detalle';
    if (row.acarreo) root.append(text('p', number.format(row.viajes ?? 0) + ' viajes · ' +
      number.format(row.toneladas ?? 0) + ' t · ' + money(cents(rate)) + ' por tonelada'));
    if (row.equipo) {
      const register = text('button', 'Registrar producción');
      register.type = 'button';
      register.onclick = () => startEntry(row);
      root.append(register);
      if (row.trabajos.length) {
        root.append(text('h4','Trabajos registrados'));
        const list = document.createElement('ul');
        for (const job of row.trabajos) {
          const item = text('li', [dateLabel(job.fecha), job.concepto, money(cents(job.monto))].filter(Boolean).join(' · '));
          const edit = text('button', 'Editar');
          edit.type = 'button';
          edit.className = 'secondary';
          edit.setAttribute('aria-label', 'Editar producción del ' + dateLabel(job.fecha) + ' · ' + row.nombre);
          edit.onclick = () => startEntry(row, job);
          item.append(' ', edit);
          list.append(item);
        }
        root.append(list);
      }
    }
    if (row.empujes?.length) {
      root.append(text('h4', 'Empuje Buques · Parte asignada'));
      const list = document.createElement('ul');
      for (const item of row.empujes) list.append(text('li',
        dateLabel(item.fecha)+' · '+item.buque+' · '+number.format(item.toneladas)+' Ton · '+money(cents(item.monto))));
      root.append(list);
    }
    const payroll = [], other = [];
    for (const expense of row.gastos) {
      const group = ['Nómina', 'Nómina fija'].includes(expense.partida) ? payroll : other;
      group.push(expense);
    }
    for (const [label, expenses] of [[row.general ? 'Nómina' : 'Nómina directa', payroll], ['Otros gastos', other]]) {
      if (!expenses.length) continue;
      const subtotal = expenses.reduce((sum, expense) => sum + cents(expense.monto), 0);
      const group = document.createElement('details');
      group.className = 'balance-gastos';
      const summary = document.createElement('summary');
      summary.append(text('strong', label), text('strong', money(subtotal)));
      group.append(summary);
      const movements = expenses.map(expense => [
        expense.fecha, expense.concepto, Number(expense.monto),
        [expense.vehiculo, expense.partida].filter(Boolean).join(' · '),
      ]);
      window.bossGastos.renderExpenseDays(group, movements, true);
      root.append(group);
    }
    if (!row.gastos.length) root.append(text('p', 'Sin gastos en este período.'));
    return root;
  }

  function metric(amount) {
    const cell = document.createElement('td');
    cell.append(text('strong', '$ ' + tableAmount.format(amount / 100)));
    return cell;
  }

  function balanceMetric(amount) {
    const cell = metric(amount);
    if (amount < 0) cell.className = 'balance-negativo';
    if (amount > 0) cell.className = 'balance-positivo';
    return cell;
  }

  function render(rows, rate, partial) {
    const table = el('filas');
    const opened = new Set([...table.querySelectorAll('button[aria-expanded="true"]')].map(button => button.dataset.key));
    table.replaceChildren();
    let production = 0, expenses = 0, equipmentStarted = false;
    for (const [key, row] of rows) {
      production += row.monto;
      expenses += row.costo;
      const summary = table.insertRow();
      summary.className = key === 'general' ? 'balance-resumen balance-general' : 'balance-resumen';
      if (row.equipo && !equipmentStarted) {
        summary.classList.add('balance-equipos-inicio');
        equipmentStarted = true;
      }
      summary.setAttribute('role', 'row');
      const unit = summary.insertCell();
      unit.setAttribute('role', 'cell');
      const button = text('button', row.nombre);
      button.setAttribute('aria-label', row.nombre);
      button.type = 'button';
      button.className = 'balance-unidad';
      button.dataset.key = key;
      unit.append(button);
      const value = metric(row.monto);
      if (row.acarreo || row.empujes?.length) {
        const tons = row.acarreo ? row.toneladas ?? 0 : row.centitoneladas / 100;
        value.append(text('small', number.format(tons) + ' Ton'));
      }
      summary.append(value, metric(row.costo), balanceMetric(row.monto - row.costo));
      const expanded = table.insertRow();
      expanded.className = 'balance-ampliado';
      expanded.setAttribute('role', 'row');
      const cell = expanded.insertCell();
      cell.colSpan = 4;
      cell.setAttribute('role', 'cell');
      cell.append(detail(row, rate));
      expanded.hidden = !opened.has(key);
      button.setAttribute('aria-expanded', String(!expanded.hidden));
      button.onclick = () => {
        expanded.hidden = !expanded.hidden;
        button.setAttribute('aria-expanded', String(!expanded.hidden));
      };
    }
    const totals = el('totales');
    const heading = text('th', partial ? 'Total parcial' : 'Total de la operación');
    heading.scope = 'row';
    heading.setAttribute('role', 'rowheader');
    totals.replaceChildren(heading, metric(production), metric(expenses), balanceMetric(production - expenses));
  }

  async function load(openEquipment) {
    const session = bossSession;
    if (session?.usuario !== 'Admin') return false;
    const seq = ++sequence;
    const status = el('estado');
    const date = el('fecha'), mode = el('modo').value;
    if (!date.value) date.value = todayCaracas();
    const [desde, hasta] = window.bossGastos.periodo(date.value, mode);
    const payrollDates = mode === 'Mensual' ? [desde, desde.slice(0,8) + '16'] : [desde];
    el('periodo').textContent = desde === hasta ? dateLabel(desde) : dateLabel(desde) + ' al ' + dateLabel(hasta);
    el('cuadro').hidden = true;
    status.textContent = 'Consultando producción y gastos…';
    try {
      const [{produccion}, empujes, ...payroll] = await Promise.all([
        requestProduction(session, {accion:'balance_produccion', desde, hasta}),
        requestProduction(session, {accion:'cortes_produccion_buques', desde, hasta})
          .then(({resultado}) => Array.isArray(resultado) ? resultado : null)
          .catch(() => null),
        ...payrollDates.map(fecha => requestProduction(session, {accion:'nomina_resumen', fecha})),
      ]);
      if (session !== bossSession || seq !== sequence) return false;
      const report = buildRows({...produccion,empujes}, payroll, mode === 'Día' ? desde : null, hasta);
      render(report.rows, produccion.tarifa, empujes === null);
      if (openEquipment) {
        const button = [...el('filas').querySelectorAll('button.balance-unidad')].find(node => node.dataset.key === openEquipment);
        if (button?.getAttribute('aria-expanded') === 'false') button.click();
      }
      el('cuadro').hidden = false;
      status.textContent = [
        empujes === null && 'El total parcial está pendiente de incluir la producción de Empuje Buques. Pulsa Actualizar para reintentar.',
        report.incomplete && 'Hay montos de nómina pendientes de definir.',
      ].filter(Boolean).join(' ');
      return empujes !== null;
    } catch (error) {
      if (seq === sequence && session === bossSession) status.textContent = error.message;
      return false;
    }
  }

  el('fecha').onchange = el('modo').onchange = () => load();
  el('cancelar').onclick = () => {
    if (saving) return;
    form.hidden = true;
    form.reset();
    attempt = null;
    editingJob = null;
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const session = bossSession;
    if (session?.usuario !== 'Admin' || saving) return;
    const {equipo, fecha, monto, concepto} = form.elements;
    const amount = monto.value.trim();
    const value = /^\d+(?:[.,]\d{1,2})?$/.test(amount) ? Number(amount.replace(',','.')) : NaN;
    const status = el('form-estado');
    const job = editingJob;
    if (!(value >= (job ? 0 : 0.01) && value < 1e12)) {
      status.textContent = 'Escribe el monto sin separador de miles y con hasta dos decimales.';
      monto.focus();
      return;
    }
    const body = {equipo:equipo.value, fecha:fecha.value, monto:value, concepto:concepto.value.trim()};
    const key = JSON.stringify(body);
    if (!job && attempt?.key !== key) attempt = {key, id:crypto.randomUUID()};
    const request = job ? {
      accion:'balance_editar_trabajo', id:job.id, ...body,
      anterior:{fecha:job.fecha, monto:Number(job.monto), concepto:job.concepto},
    } : {accion:'balance_registrar_trabajo', id:attempt.id, ...body};
    saving = true;
    const controls = [...form.elements];
    controls.forEach(control => control.disabled = true);
    status.textContent = 'Guardando…';
    try {
      await requestProduction(session, request);
      if (session !== bossSession) return;
      attempt = null;
      editingJob = null;
      form.hidden = true;
      form.reset();
      el('fecha').value = body.fecha;
      if (await load(body.equipo)) {
        const notice = el('estado');
        notice.textContent = [job ? 'Producción actualizada.' : 'Producción registrada.', notice.textContent].filter(Boolean).join(' ');
      }
    } catch (error) {
      if (session === bossSession) status.textContent = error.message;
    } finally {
      saving = false;
      controls.forEach(control => control.disabled = false);
    }
  };

  window.abrirBalanceProduccion = () => {
    el('modo').value = 'Mensual';
    return window.actualizarBalanceProduccion();
  };
  window.recargarTablaBalance = () => load();
  window.actualizarBalanceProduccion = async () => {
    const [balance, cortes] = await Promise.all([load(), window.cargarCortesAcarreo?.()]);
    if (cortes === undefined) {
      const mensaje = 'No se pudieron cargar los controles. Vuelve a abrir la app para reintentar.';
      document.getElementById('cortes-estado').textContent = mensaje;
      document.getElementById('buques-estado').textContent = mensaje;
    }
    return balance && cortes === true;
  };
  window.resetBalanceProduccion = () => {
    window.resetCortesAcarreo?.();
    sequence++;
    attempt = null;
    editingJob = null;
    form.reset();
    form.hidden = true;
    el('form-estado').textContent = '';
    el('fecha').value = '';
    el('modo').value = 'Mensual';
    el('tab').hidden = true;
    el('filas').replaceChildren();
    el('totales').replaceChildren();
    el('periodo').textContent = '';
    el('estado').textContent = '';
    el('cuadro').hidden = true;
    const section = document.getElementById('balance-produccion');
    if (!section.classList.contains('show')) return;
    section.classList.remove('show');
    document.querySelector('[data-tab="tablero"]').classList.add('active');
    el('tab').classList.remove('active');
    document.getElementById('tablero').classList.add('show');
  };
})();
