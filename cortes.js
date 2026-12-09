function configurarCortes(prefix, buques = false) {
  const el = id => document.getElementById(prefix + '-' + id);
  const text = (tag, value) => Object.assign(document.createElement(tag), {textContent:value});
  const number = new Intl.NumberFormat('es-VE', {minimumFractionDigits:2, maximumFractionDigits:2});
  const money = amount => 'USD ' + number.format(Number(amount));
  const date = day => day.split('-').reverse().join('/');
  const period = (start, end) => start === end ? date(end) : date(start) + ' al ' + date(end);
  const shortPeriod = (start,end) => {
    if (start===end || start.slice(0,7)!==end.slice(0,7)) return period(start,end);
    const endLabel = new Date(end+'T00:00:00Z').toLocaleDateString('es-VE',{day:'2-digit',month:'short',timeZone:'UTC'});
    return start.slice(-2)+'–'+endLabel+' '+end.slice(0,4);
  };
  const decimal = value => /^\d+(?:[.,]\d{1,2})?$/.test(value.trim()) ? Number(value.trim().replace(',','.')) : NaN;
  const creation = el('nuevo'), payment = el('abono');
  let listVersion = 0, quoteVersion = 0, quote = null, open = null, busy = false;
  let cutAttempt, paymentAttempt, editingCut = null;
  const shareFields = buques ? ['porcentaje_d8r','porcentaje_hl770','porcentaje_jumbo']
    .map(name => creation.elements.namedItem(name)) : [];
  const shareFormat = new Intl.NumberFormat('es-VE',{maximumFractionDigits:2});
  const defaultShares = [3334,3333,3333];

  function readShares() {
    return shareFields.map(field => Math.round(decimal(field.value) * 100));
  }

  function updateShareTotal() {
    const shares = readShares();
    const total = shares.reduce((sum,value) => sum + value, 0);
    el('reparto-total').textContent = Number.isFinite(total) ?
      shareFormat.format(total / 100) + ' % de 100 %' : 'Completa los tres porcentajes.';
  }

  function setupShipForm(cut = null) {
    editingCut = cut;
    el('form-titulo').textContent = cut ? 'Editar corte' : 'Registrar empuje';
    el('guardar').textContent = cut ? 'Guardar cambios' : 'Guardar empuje';
    if (cut) {
      const {buque,fecha,fecha_draft,toneladas,importe,observacion} = creation.elements;
      buque.value = cut.buque;
      fecha.value = cut.desde;
      fecha_draft.value = cut.fecha_draft ?? '';
      toneladas.value = Number(cut.toneladas_buque).toFixed(2).replace('.', ',');
      importe.value = Number(cut.importe).toFixed(2).replace('.', ',');
      observacion.value = cut.observacion;
    }
    const shares = cut?.reparto ?? defaultShares;
    shareFields.forEach((field,index) => field.value = shareFormat.format(shares[index] / 100));
    updateShareTotal();
  }

  function status(message) {
    el('estado').textContent = message;
  }

  function invalidateQuote() {
    quoteVersion++;
    quote = null;
    el('consulta').textContent = '';
    if (buques) return;
    el('cierre').hidden = true;
    el('consultar').disabled = false;
  }

  function recalcular() {
    const {aprobadas, tarifa, observacion} = creation.elements;
    const tons = decimal(aprobadas.value), rate = decimal(tarifa.value);
    const scaled = Math.round(tons * 100) * Math.round(rate * 100);
    const amount = Number.isSafeInteger(scaled) && tons > 0 && rate > 0 ? money(Math.round(scaled / 100) / 100) : '—';
    el('importe').textContent = 'Importe del corte · ' + amount;
    observacion.required = !!quote && Number.isFinite(tons) && tons !== quote.toneladas;
  }

  function beginPayment(cut) {
    if (busy) return;
    paymentAttempt = null;
    payment.reset();
    payment.elements.corte.value = cut.id;
    payment.elements.fecha.value = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Caracas'}).format(new Date());
    el('abono-periodo').textContent = (buques ? cut.buque+' · ' : '')+period(cut.desde,cut.hasta) + ' · Pendiente ' + money(cut.pendiente);
    payment.hidden = false;
    payment.elements.monto.focus();
  }

  function cutDetail(cut) {
    const root = document.createElement('div');
    root.className = 'balance-detalle';
    const info = document.createElement('dl');
    const metrics = buques ? [
      ['Fecha de empuje', date(cut.desde)],
      ['Toneladas empujadas', number.format(cut.toneladas_buque)+' Ton'],
    ] : [
      ['Toneladas registradas', number.format(cut.toneladas_registradas)+' Ton'],
      ['Toneladas aprobadas', number.format(cut.toneladas_aprobadas)+' Ton'],
      ['Tarifa', money(cut.tarifa)+' por Ton'],
    ];
    for (const [label,value] of metrics) info.append(text('dt',label),text('dd',value));
    root.append(info);
    if (buques) {
      root.append(text('h4','Reparto entre equipos'));
      if (cut.reparto) {
        const shares = document.createElement('dl');
        shares.className = 'buques-reparto';
        availabilityExtra.forEach(({nombre},index) =>
          shares.append(text('dt',nombre),text('dd',shareFormat.format(cut.reparto[index] / 100)+' %')));
        root.append(shares);
      } else {
        root.append(text('p','Partes iguales'));
      }
    }
    if (cut.observacion) root.append(text('p',cut.observacion));
    root.append(text('h4','Abonos del corte'));
    if (!cut.abonos.length) root.append(text('p','Aún no hay abonos.'));
    for (const abono of cut.abonos) {
      root.append(text('p',[date(abono.fecha),abono.referencia,money(abono.monto)].filter(Boolean).join(' · ')));
    }
    const actions = document.createElement('div');
    actions.className = 'cortes-acciones';
    if (buques) {
      const edit = text('button','Editar corte');
      edit.type = 'button';
      edit.className = 'secondary';
      edit.onclick = () => {
        if (busy || !creation.hidden) return;
        cutAttempt = null;
        creation.reset();
        invalidateQuote();
        setupShipForm(cut);
        creation.hidden = false;
        creation.scrollIntoView({block:'nearest'});
        creation.elements.buque.focus();
      };
      actions.append(edit);
    }
    if (Number(cut.pendiente)>0) {
      const button = text('button','+ Registrar abono');
      button.type = 'button';
      button.onclick = () => beginPayment(cut);
      actions.append(button);
    }
    if (actions.childElementCount) root.append(actions);
    return root;
  }

  function render(cuts) {
    const rows = el('filas');
    rows.replaceChildren();
    const totals = [0,0,0];
    el('tabla').hidden = cuts.length===0;
    for (const cut of cuts) {
      const row = rows.insertRow();
      row.className = 'balance-resumen';
      const summary = row.insertCell();
      const button = text('button',buques ? cut.buque : shortPeriod(cut.desde,cut.hasta));
      button.setAttribute('aria-label',buques ? cut.buque+' · '+date(cut.desde) : period(cut.desde,cut.hasta));
      button.className = 'balance-unidad';
      button.type = 'button';
      summary.append(button);
      if (buques) {
        const draft = text('span',cut.fecha_draft ? 'Draft · ' + date(cut.fecha_draft) : 'Draft sin fecha');
        draft.className = 'buques-draft';
        summary.append(draft);
      }
      const paid = Number(cut.pendiente)===0;
      const label = text('small',paid?'Pagado':Number(cut.abonado)>0?'Abono parcial':'Por cobrar');
      label.className = paid?'cortes-pagado':'cortes-pendiente';
      summary.append(label);
      [cut.importe,cut.abonado,cut.pendiente].forEach((amount,index) => {
        row.insertCell().append(text('strong',number.format(amount)));
        totals[index] += Math.round(Number(amount) * 100);
      });
      row.lastElementChild.className = label.className;

      const expanded = rows.insertRow();
      expanded.className = 'balance-ampliado';
      expanded.id = 'corte-' + cut.id;
      const cell = expanded.insertCell();
      cell.colSpan = 4;
      cell.append(cutDetail(cut));
      button.setAttribute('aria-controls',expanded.id);
      const refresh = () => {
        expanded.hidden = open!==cut.id;
        button.setAttribute('aria-expanded',String(!expanded.hidden));
      };
      refresh();
      button.onclick = () => {
        const previous = open && document.getElementById('corte-'+open);
        if (previous && previous!==expanded) {
          previous.hidden = true;
          previous.previousElementSibling.querySelector('button').setAttribute('aria-expanded','false');
        }
        open = open===cut.id ? null : cut.id;
        refresh();
      };
    }
    const foot = el('totales');
    const label = text('th','Total');
    label.scope = 'row';
    foot.replaceChildren(label, ...totals.map(cents => text('td',number.format(cents / 100))));
  }

  async function load(message = '') {
    const session = bossSession;
    if (session?.usuario!=='Admin') return;
    const token = ++listVersion;
    status(buques ? 'Consultando empujes…' : 'Consultando cortes de acarreo…');
    try {
      const {resultado} = await requestProduction(session,{accion:'cortes_listar',tipo:buques?'buques':'acarreo'});
      if (token!==listVersion || session!==bossSession) return;
      render(resultado);
      status([message,resultado.length?'':buques?'Aún no hay empujes registrados.':'Aún no hay cortes de acarreo.'].filter(Boolean).join(' '));
      return true;
    } catch (error) {
      if (token===listVersion && session===bossSession) status(error.message);
      return false;
    }
  }

  async function save(form, body, attempt, message, afterSave) {
    const session = bossSession;
    if (session?.usuario!=='Admin' || busy) return;
    const key = JSON.stringify(body);
    const id = attempt?.key===key ? attempt.id : crypto.randomUUID();
    if (form===creation) cutAttempt = {key,id};
    else paymentAttempt = {key,id};
    busy = true;
    const controls = [...form.elements].filter(control => !control.disabled);
    controls.forEach(control => {control.disabled = true;});
    el(form===creation?'consulta':'abono-estado').textContent = 'Guardando…';
    try {
      await requestProduction(session,{...body,id});
      if (session!==bossSession) return;
      afterSave(id);
      form.hidden = true;
      form.reset();
      await load(message);
    } catch (error) {
      if (session===bossSession) el(form===creation?'consulta':'abono-estado').textContent = error.message;
    } finally {
      busy = false;
      controls.forEach(control => {control.disabled = false;});
    }
  }

  el('agregar').onclick = () => {
    if (busy || !creation.hidden) return;
    cutAttempt = null;
    creation.reset();
    invalidateQuote();
    const baseDate = document.getElementById('balance-fecha').value;
    if (buques) {
      setupShipForm();
      creation.elements.fecha.value = baseDate || new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Caracas'}).format(new Date());
    } else if (baseDate) {
      const [desde,hasta] = window.bossGastos.periodo(baseDate,document.getElementById('balance-modo').value);
      creation.elements.desde.value = desde;
      creation.elements.hasta.value = hasta;
    }
    creation.hidden = false;
    (buques?creation.elements.buque:creation.elements.desde).focus();
  };
  if (!buques) {
    creation.elements.desde.oninput = creation.elements.hasta.oninput = invalidateQuote;
    creation.elements.aprobadas.oninput = creation.elements.tarifa.oninput = recalcular;
    el('consultar').onclick = async () => {
      const session = bossSession;
      if (session?.usuario!=='Admin' || busy) return;
      const {desde,hasta,aprobadas,tarifa} = creation.elements;
      if (!desde.reportValidity() || !hasta.reportValidity()) return;
      if (desde.value>hasta.value) {
        el('consulta').textContent = 'La fecha final debe ser igual o posterior a la inicial.';
        return;
      }
      const previous = quote;
      invalidateQuote();
      const token = quoteVersion;
      const query = {desde:desde.value,hasta:hasta.value};
      el('consultar').disabled = true;
      el('consulta').textContent = 'Consultando toneladas…';
      try {
        const {resultado} = await requestProduction(session,{accion:'cortes_consultar',...query});
        if (token!==quoteVersion || session!==bossSession) return;
        if (previous?.desde!==query.desde || previous?.hasta!==query.hasta) {
          aprobadas.value = resultado.toneladas;
          tarifa.value = Number(resultado.tarifa).toFixed(2).replace('.',',');
        } else if (decimal(aprobadas.value)===previous.toneladas) {
          aprobadas.value = resultado.toneladas;
        }
        quote = {...query,toneladas:Number(resultado.toneladas)};
        el('registradas').textContent = number.format(quote.toneladas)+' Ton';
        el('cierre').hidden = false;
        el('consulta').textContent = '';
        recalcular();
      } catch (error) {
        if (token===quoteVersion && session===bossSession) el('consulta').textContent = error.message;
      } finally {
        if (token===quoteVersion && session===bossSession) el('consultar').disabled = false;
      }
    };
    creation.onsubmit = event => {
      event.preventDefault();
      if (!quote || busy) return;
      const {aprobadas,tarifa,observacion} = creation.elements;
      if (!(decimal(aprobadas.value)>0 && decimal(tarifa.value)>0)) {
        el('consulta').textContent = 'Ingresa toneladas y tarifa mayores a cero, con hasta dos decimales.';
        return;
      }
      return save(creation,{accion:'cortes_cerrar',desde:quote.desde,hasta:quote.hasta,registradas:quote.toneladas,
        aprobadas:decimal(aprobadas.value),tarifa:decimal(tarifa.value),observacion:observacion.value.trim()},
      cutAttempt,'Corte cerrado.',id => {open = id;cutAttempt = null;invalidateQuote();});
    };
  } else {
    shareFields.forEach(field => field.oninput = updateShareTotal);
    creation.onsubmit = event => {
      event.preventDefault();
      if (busy) return;
      const reparto = readShares();
      if (!reparto.every(value => value >= 0 && value <= 10000) || reparto.reduce((sum,value) => sum + value,0) !== 10000) {
        el('consulta').textContent = 'Los porcentajes deben sumar 100 %.';
        return;
      }
      const {buque,fecha,fecha_draft,toneladas,importe,observacion} = creation.elements;
      const tons = decimal(toneladas.value), amount = decimal(importe.value);
      if (!(tons>0 && amount>0) || !buque.value.trim()) {
        el('consulta').textContent = 'Ingresa el nombre, las toneladas y el importe acordado.';
        return;
      }
      const cut = editingCut;
      const fields = {tipo:'buques',buque:buque.value.trim(),desde:fecha.value,hasta:fecha.value,
        fecha_draft:fecha_draft.value || null,toneladas_buque:tons,importe:amount,observacion:observacion.value.trim()};
      if (!cut || cut.reparto || reparto.some((value,index) => value !== defaultShares[index])) fields.reparto = reparto;
      const body = cut ? {...fields, accion:'cortes_editar_buque', corte:cut.id, anterior:{
        desde:cut.desde, buque:cut.buque, fecha_draft:cut.fecha_draft ?? null, toneladas_buque:Number(cut.toneladas_buque),
        importe:Number(cut.importe), observacion:cut.observacion, reparto:cut.reparto ?? null,
      }} : {...fields, accion:'cortes_cerrar'};
      return save(creation,body,cutAttempt,cut?'Corte actualizado.':'Empuje registrado.',id => {
          open = cut?.id ?? id;
          cutAttempt = null;
          editingCut = null;
          window.recargarTablaBalance();
        });
    };
  }
  payment.onsubmit = event => {
    event.preventDefault();
    if (busy) return;
    const {corte,fecha,monto,referencia} = payment.elements;
    if (!(decimal(monto.value)>0)) {
      el('abono-estado').textContent = 'Ingresa un monto positivo con hasta dos decimales.';
      return;
    }
    return save(payment,{accion:'cortes_abonar',corte:corte.value,fecha:fecha.value,monto:decimal(monto.value),referencia:referencia.value.trim()},
      paymentAttempt,'Abono registrado.',() => {open = corte.value;paymentAttempt = null;el('abono-estado').textContent = '';});
  };
  el('cancelar-corte').onclick = () => {
    if (busy) return;
    creation.hidden = true;
    invalidateQuote();
  };
  el('cancelar-abono').onclick = () => {
    if (busy) return;
    payment.hidden = true;
    el('abono-estado').textContent = '';
  };
  function reset() {
    listVersion++;
    cutAttempt = paymentAttempt = open = null;
    editingCut = null;
    for (const form of [creation,payment]) {
      form.reset();
      form.hidden = true;
    }
    invalidateQuote();
    el('abono-estado').textContent = '';
    el('filas').replaceChildren();
    el('totales').replaceChildren();
    el('tabla').hidden = true;
    status('');
  }

  return {load,reset};
}

(() => {
  const acarreo = configurarCortes('cortes');
  const buques = document.getElementById('buques-nuevo') ? configurarCortes('buques', true) : null;
  window.cargarCortesAcarreo = async () => {
    const results = await Promise.all([acarreo.load(), buques ? buques.load() : true]);
    return results.every(Boolean);
  };
  window.resetCortesAcarreo = () => {acarreo.reset();buques?.reset();};
})();
