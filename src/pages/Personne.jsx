import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  getPersonnes, getFiches, getNotes, getHiddenNotes,
  deleteFiche, toggleNoteHidden, addFiche, addPersonne, slugify, resetServeur, getDette,
  getBopGlobal, setBopGlobal, getDettes, saveDettes, deletePersonne, archiveToAncienServeur,
  annulerRemboursement, getServeurMonthReports, saveServeurMonthReports, setPersonneMensuel,
} from '../db';
import jsPDF from 'jspdf';
import { saveAs } from 'file-saver';

const todayStr = () => new Date().toISOString().slice(0, 10);
const curMoisStr = () => new Date().toISOString().slice(0, 7);
const fmtMois = (m) => {
  if (!m) return '';
  const [y, mo] = m.split('-');
  const names = ['Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc'];
  return `${names[parseInt(mo, 10) - 1]} ${y}`;
};
const nextMonth = (mois) => {
  const [y, m] = mois.split('-').map(Number);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
};

const fmt = (n) => Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (d) => d ? d.split('-').reverse().join('/') : '';

export default function Personne() {
  const { key } = useParams();
  const navigate = useNavigate();
  const [personne, setPersonne] = useState(null);
  const [fiches, setFiches] = useState([]);
  const [notes, setNotes] = useState([]);
  const [hidden, setHidden] = useState([]);
  const [showAnnulees, setShowAnnulees] = useState(false);
  const [bopInput, setBopInput] = useState('');
  const [bkInput, setBkInput] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmSupprimer, setConfirmSupprimer] = useState(false);
  const [dette, setDette] = useState(0);
  const [showDetteEdit, setShowDetteEdit] = useState(false);
  const [detteInput, setDetteInput] = useState('');
  const [bopGlobal, setBopGlobalState] = useState(0);
  const [bopGlobalInput, setBopGlobalInput] = useState('');
  const [selectedMois, setSelectedMois] = useState(null);
  const [monthReports, setMonthReports] = useState({});
  const [confirmValider, setConfirmValider] = useState(false);
  const [msg, setMsg] = useState('');

  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(''), 2500); };

  const load = () => {
    const personnes = getPersonnes();
    const p = personnes.find((p) => p.key === key);
    setPersonne(p || { key, nom: key });
    setFiches(getFiches());
    setNotes(getNotes());
    setHidden(getHiddenNotes());
    setDette(getDette(key));
    setBopGlobalState(getBopGlobal(key));
    setMonthReports(getServeurMonthReports());
    setSelectedMois((prev) => prev || curMoisStr());
  };

  useEffect(() => { load(); }, [key]);

  const isMensuel = personne?.mensuel === true;

  const salaires = fiches.filter((f) => f.personne_key === key && f.type === 'salaire');
  const bopFiches = fiches.filter((f) => f.personne_key === key && f.type === 'bop');
  const bkFiches = fiches.filter((f) => f.personne_key === key && f.type === 'bk');
  // Cas 2 : fiches crédit générées par un remboursement d'une note d'une session passée
  const rembFiches = fiches.filter((f) => f.personne_key === key && f.type === 'remboursement_note');
  // IDs des notes ayant une fiche remboursement — utilisés pour les exclure des notes actives
  const rembNoteIds = new Set(rembFiches.map((f) => f.noteId).filter(Boolean));
  const notesRecues = notes.filter((n) => n.destinataire_key === key && !hidden.includes(n.id));
  const notesRecuesAll = notes.filter((n) => n.destinataire_key === key);

  // Month filter: in mensuel mode, show only the selected month
  const mf = (item) => !isMensuel || (item.date || '').substring(0, 7) === selectedMois;
  const salairesDisp = salaires.filter(mf);
  const bopDisp = bopFiches.filter(mf);
  const bkDisp = bkFiches.filter(mf);
  const rembDisp = rembFiches.filter(mf);
  const notesRecuesDisp = notesRecues.filter(mf);
  // Cas 1 : notes remboursées pendant la session courante (affichées barrées)
  const notesCase1 = notesRecuesDisp.filter((n) => n.rembourse && !n.etaitCacheeAvantRembourse);

  // Build month list for the selector (all months with any data)
  const allMonthsSet = new Set([curMoisStr()]);
  [...salaires, ...bopFiches, ...bkFiches, ...rembFiches, ...notesRecues].forEach((x) => {
    if (x.date) allMonthsSet.add(x.date.substring(0, 7));
  });
  const moisList = [...allMonthsSet].sort().reverse();

  const totalSalaires = salairesDisp.reduce((a, b) => a + b.montant, 0);
  // Exclude annulée, reimbursed, and Cas2 notes — their credit is counted in totalRemb
  const totalNotes = notesRecuesDisp.filter((n) => !n.annulee && !n.rembourse && !rembNoteIds.has(n.id)).reduce((a, b) => a + b.montant, 0);
  const totalBop = bopDisp.reduce((a, b) => a + b.montant, 0);
  const totalBk = bkDisp.reduce((a, b) => a + b.montant, 0);
  const totalRemb = rembDisp.reduce((a, b) => a + Math.abs(b.montant), 0);
  // Carry-over: in mensuel mode use month report if available, else fall back to global dette
  const keyReports = monthReports[key] || {};
  const reportDuMoisPrecedent = isMensuel
    ? (keyReports[selectedMois] !== undefined ? keyReports[selectedMois] : dette)
    : dette;
  const totalGeneral = totalSalaires + totalNotes + totalRemb - totalBop - totalBk + reportDuMoisPrecedent;

  const handleAnnulerRemboursement = (noteId) => { annulerRemboursement(noteId); load(); };

  const handleValiderMois = () => {
    const reports = getServeurMonthReports();
    const keyRep = reports[key] || {};
    keyRep[nextMonth(selectedMois)] = totalGeneral < 0 ? totalGeneral : 0;
    reports[key] = keyRep;
    saveServeurMonthReports(reports);
    setConfirmValider(false);
    load();
    flash(`✓ ${fmtMois(selectedMois)} validé — Report : ${totalGeneral < 0 ? fmt(totalGeneral) : '0,00'} €`);
  };

  const handleToggleMensuel = () => {
    setPersonneMensuel(key, !isMensuel);
    load();
  };

  const handleReset = () => {
    resetServeur(key);
    setConfirmReset(false);
    load();
  };

  const handleDeleteFiche = (id) => {
    deleteFiche(id);
    load();
  };

  const handleHideNote = (id) => {
    toggleNoteHidden(id);
    load();
  };

  const handleAddBop = () => {
    if (!bopInput) return;
    addPersonne(personne.nom);
    addFiche(key, personne.nom, new Date().toISOString().slice(0, 10), parseFloat(bopInput), 'bop');
    setBopInput('');
    load();
  };

  const handleAddBk = () => {
    if (!bkInput) return;
    addPersonne(personne.nom);
    addFiche(key, personne.nom, new Date().toISOString().slice(0, 10), parseFloat(bkInput), 'bk');
    setBkInput('');
    load();
  };

  const handlePrint = () => {
    const nom = personne?.nom || key;
    const activeNotes = notesRecuesDisp.filter((n) => !n.annulee && !n.rembourse && !rembNoteIds.has(n.id));
    const row = (cells, cls = '') => `<tr class="${cls}">${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
    const rowH = (cells) => `<tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr>`;

    const salairesRows = salairesDisp.map((f) => row([fmtDate(f.date), fmt(f.montant) + ' €'])).join('');
    const noteRows = activeNotes.map((n) => row([n.personne || '', fmtDate(n.date), fmt(n.montant) + ' €'])).join('');
    const case1Rows = notesCase1.map((n) => row([n.personne || '', fmtDate(n.date), fmt(n.montant) + ' €'], 'barre')).join('');
    const rembRows = rembDisp.map((f) => row([f.notePersonne || '', fmtDate(f.noteDate || f.date), '+' + fmt(Math.abs(f.montant)) + ' €'])).join('');

    const bopSection = bopDisp.length ? `
      <h3 class="bop-titre">BOP (déduit du total)</h3>
      <table><thead>${rowH(['Date', 'Montant'])}</thead><tbody>
        ${bopDisp.map((f) => row([fmtDate(f.date), fmt(f.montant) + ' €'])).join('')}
        ${row(['Total BOP', fmt(totalBop) + ' €'], 'total-row')}
      </tbody></table>` : '';

    const bkSection = bkDisp.length ? `
      <h3 class="bk-titre">BK (déduit du total)</h3>
      <table><thead>${rowH(['Date', 'Montant'])}</thead><tbody>
        ${bkDisp.map((f) => row([fmtDate(f.date), fmt(f.montant) + ' €'])).join('')}
        ${row(['Total BK', fmt(totalBk) + ' €'], 'total-row')}
      </tbody></table>` : '';

    const formula = `${fmt(totalSalaires)} (sal.) + ${fmt(totalNotes)} (notes) + ${fmt(totalRemb)} (remb.) − ${fmt(totalBop)} (BOP) − ${fmt(totalBk)} (BK)${dette !== 0 ? ` + ${fmt(dette)} (report)` : ''} = ${fmt(totalGeneral)} €`;

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${nom}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Arial,sans-serif;font-size:9pt;padding:12mm;color:#000}
  h1{font-size:13pt;margin-bottom:6px}
  .dette{color:#dc2626;font-weight:700;margin-bottom:8px;font-size:9pt}
  .deux-cols{display:flex;gap:14px;margin-bottom:12px;align-items:flex-start}
  .col{flex:1}
  .col-titre{font-size:8pt;font-weight:700;margin-bottom:3px}
  table{border-collapse:collapse;width:100%;margin-bottom:6px}
  td,th{border:1px solid #555;padding:2px 5px;font-size:8pt}
  th{background:#f0f0f0;font-weight:700;text-align:left}
  .total-row td{font-weight:700}
  .barre td{color:#999;text-decoration:line-through}
  .remb-titre td{color:#2563eb;font-weight:700;background:#eff6ff}
  .bop-titre{color:#dc2626;font-size:9pt;font-weight:700;margin:10px 0 3px}
  .bk-titre{color:#ea580c;font-size:9pt;font-weight:700;margin:10px 0 3px}
  .grand-total{font-size:13pt;font-weight:700;margin-top:12px}
  .formule{font-size:7.5pt;color:#555;margin-top:3px}
  .bop-global{color:#dc2626;margin-top:8px;font-size:9pt}
  @media print{@page{size:A4 portrait;margin:10mm}body{padding:0}}
</style></head><body>
<h1>${nom}</h1>
${dette < 0 ? `<p class="dette">Report période précédente : ${fmt(dette)} €</p>` : ''}
<div class="deux-cols">
  <div class="col">
    <div class="col-titre">Salaires</div>
    <table><thead>${rowH(['Date', 'Montant'])}</thead><tbody>
      ${salairesRows}
      ${row(['Total', fmt(totalSalaires) + ' €'], 'total-row')}
    </tbody></table>
  </div>
  <div class="col">
    <div class="col-titre">Notes clients reçues</div>
    <table><thead>${rowH(['Client', 'Date', 'Montant'])}</thead><tbody>
      ${noteRows}${case1Rows}
      ${row(['Total notes', '', fmt(totalNotes) + ' €'], 'total-row')}
      ${rembFiches.length ? `<tr class="remb-titre"><td colspan="3">Notes remboursées</td></tr>${rembRows}${row(['Total remb.', '', '+' + fmt(totalRemb) + ' €'], 'total-row')}` : ''}
    </tbody></table>
  </div>
</div>
${bopSection}${bkSection}
<p class="grand-total">Total Général : ${fmt(totalGeneral)} €</p>
<p class="formule">${formula}</p>
${bopGlobal !== 0 ? `<p class="bop-global">BOP total : ${fmt(bopGlobal)} €</p>` : ''}
<script>setTimeout(()=>window.print(),400);</script>
</body></html>`;

    const w = window.open('', '_blank');
    w.document.write(html);
    w.document.close();
  };

  const exportPDF = () => {
    const doc = new jsPDF('p', 'mm', 'a4');
    const margin = 12;
    const rowH = 7;

    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text(personne?.nom || key, margin, 12);
    doc.setFont(undefined, 'normal');

    let y = 20;

    // Report dette en tête si négatif
    if (dette < 0) {
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(220, 38, 38);
      doc.text(`Report dette : ${fmt(dette)} €`, margin, y);
      doc.setTextColor(0, 0, 0);
      doc.setFont(undefined, 'normal');
      y += 8;
    }

    y += 2;

    // Left table: Salaires (Date | Montant)
    const leftX = margin;
    const leftCols = [{ header: 'Date', w: 28 }, { header: 'Montant', w: 30 }];
    const leftW = leftCols.reduce((a, c) => a + c.w, 0); // 58mm

    // Right table: Notes clients (Client | Date | Montant)
    const rightX = leftX + leftW + 8;
    const rightCols = [{ header: 'Client', w: 44 }, { header: 'Date', w: 22 }, { header: 'Montant', w: 26 }];

    const drawRow = (startX, cols, cy, cells, bold = false, strikethrough = false) => {
      let x = startX;
      doc.setFont(undefined, bold ? 'bold' : 'normal');
      doc.setFontSize(bold ? 8.5 : 8);
      if (strikethrough) doc.setTextColor(150, 150, 150);
      cols.forEach((col, i) => {
        doc.rect(x, cy, col.w, rowH);
        const val = cells[i];
        if (val !== undefined && val !== '') {
          let txt = String(val);
          const maxW = col.w - 2;
          while (doc.getTextWidth(txt) > maxW && txt.length > 1) txt = txt.slice(0, -1);
          doc.text(txt, x + 1.2, cy + rowH - 1.8);
          if (strikethrough) {
            const tw = Math.min(doc.getTextWidth(String(val)), maxW);
            doc.setLineWidth(0.3);
            doc.line(x + 1.2, cy + rowH / 2, x + 1.2 + tw, cy + rowH / 2);
          }
        }
        x += col.w;
      });
      if (strikethrough) doc.setTextColor(0, 0, 0);
    };

    // Section labels above tables
    doc.setFontSize(8.5);
    doc.setFont(undefined, 'bold');
    doc.text('Salaires', leftX, y - 1);
    doc.text('Notes clients reçues', rightX, y - 1);
    doc.setFont(undefined, 'normal');

    // Headers
    drawRow(leftX, leftCols, y, leftCols.map((c) => c.header), true);
    drawRow(rightX, rightCols, y, rightCols.map((c) => c.header), true);

    let leftY = y + rowH;
    let rightY = y + rowH;

    // Salaires rows
    salairesDisp.forEach((f) => {
      drawRow(leftX, leftCols, leftY, [fmtDate(f.date), fmt(f.montant) + ' €']);
      leftY += rowH;
    });
    // Salaires total
    drawRow(leftX, leftCols, leftY, ['Total', fmt(totalSalaires) + ' €'], true);
    leftY += rowH;

    // Notes clients rows — actives normales + Case 1 barrées
    const activeNotes = notesRecuesDisp.filter((n) => !n.annulee && !n.rembourse && !rembNoteIds.has(n.id));
    activeNotes.forEach((n) => {
      drawRow(rightX, rightCols, rightY, [n.personne || '', fmtDate(n.date), fmt(n.montant) + ' €']);
      rightY += rowH;
    });
    notesCase1.forEach((n) => {
      drawRow(rightX, rightCols, rightY, [n.personne || '', fmtDate(n.date), fmt(n.montant) + ' €'], false, true);
      rightY += rowH;
    });
    // Notes total
    drawRow(rightX, rightCols, rightY, ['Total notes', '', fmt(totalNotes) + ' €'], true);
    rightY += rowH;

    // Notes remboursées (Case 2 uniquement : crédits session passée)
    if (rembDisp.length > 0) {
      doc.setFontSize(7.5);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(37, 99, 235);
      doc.text('Notes remboursées', rightX + 1, rightY + rowH - 2);
      doc.setTextColor(0, 0, 0);
      doc.setFont(undefined, 'normal');
      doc.rect(rightX, rightY, rightCols.reduce((a, c) => a + c.w, 0), rowH);
      rightY += rowH;
      rembDisp.forEach((f) => {
        drawRow(rightX, rightCols, rightY, [f.notePersonne || '', fmtDate(f.noteDate || f.date), '+' + fmt(Math.abs(f.montant)) + ' €']);
        rightY += rowH;
      });
      drawRow(rightX, rightCols, rightY, ['Total remb.', '', '+' + fmt(totalRemb) + ' €'], true);
      rightY += rowH;
    }

    y = Math.max(leftY, rightY) + 8;

    // BOP section
    const sectionCols = [{ header: 'Date', w: 28 }, { header: 'Montant', w: 30 }];
    if (bopDisp.length > 0) {
      doc.setFontSize(8.5);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(220, 38, 38);
      doc.text('BOP (déduit du total)', margin, y - 1);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(0, 0, 0);
      drawRow(margin, sectionCols, y, sectionCols.map((c) => c.header), true);
      y += rowH;
      bopDisp.forEach((f) => {
        drawRow(margin, sectionCols, y, [fmtDate(f.date), fmt(f.montant) + ' €']);
        y += rowH;
      });
      drawRow(margin, sectionCols, y, ['Total BOP', fmt(totalBop) + ' €'], true);
      y += rowH + 8;
    }

    // BK section
    if (bkDisp.length > 0) {
      doc.setFontSize(8.5);
      doc.setFont(undefined, 'bold');
      doc.setTextColor(234, 88, 12);
      doc.text('BK (déduit du total)', margin, y - 1);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(0, 0, 0);
      drawRow(margin, sectionCols, y, sectionCols.map((c) => c.header), true);
      y += rowH;
      bkDisp.forEach((f) => {
        drawRow(margin, sectionCols, y, [fmtDate(f.date), fmt(f.montant) + ' €']);
        y += rowH;
      });
      drawRow(margin, sectionCols, y, ['Total BK', fmt(totalBk) + ' €'], true);
      y += rowH + 8;
    }

    // Grand total
    doc.setFontSize(11);
    doc.setFont(undefined, 'bold');
    doc.text(`Total Général : ${fmt(totalGeneral)} €`, margin, y);
    y += 6;
    doc.setFontSize(8);
    doc.setFont(undefined, 'normal');
    let formula = `${fmt(totalSalaires)} (sal.) + ${fmt(totalNotes)} (notes) + ${fmt(totalRemb)} (remb.) - ${fmt(totalBop)} (BOP) - ${fmt(totalBk)} (BK)`;
    if (dette !== 0) formula += ` + ${fmt(dette)} (report)`;
    formula += ` = ${fmt(totalGeneral)} €`;
    doc.text(formula, margin, y);

    if (bopGlobal !== 0) {
      y += 8;
      doc.setFontSize(9);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(220, 38, 38);
      doc.text(`BOP total : ${fmt(bopGlobal)} €`, margin, y);
      doc.setTextColor(0, 0, 0);
    }

    doc.save(`${key}.pdf`);
  };

  const exportWord = async () => {
    const { Document, Table, TableRow, TableCell, Paragraph, TextRun, HeadingLevel, AlignmentType, WidthType, BorderStyle, Packer } = await import('docx');

    const makeRow = (cells, bold = false) => new TableRow({
      children: cells.map((text) => new TableCell({
        children: [new Paragraph({ children: [new TextRun({ text: String(text), bold })] })],
        width: { size: 16, type: WidthType.PERCENTAGE },
      })),
    });

    const rows = [];
    rows.push(makeRow(['Date salaire', 'Montant sal.', 'Personne note', 'Montant note', 'BOP', 'BK'], true));

    const activeNotesW = notesRecuesDisp.filter(n => !n.annulee);
    const maxLen = Math.max(salairesDisp.length, activeNotesW.length, bopDisp.length, bkDisp.length, 1);
    for (let i = 0; i < maxLen; i++) {
      rows.push(makeRow([
        salairesDisp[i] ? fmtDate(salairesDisp[i].date) : '',
        salairesDisp[i] ? fmt(salairesDisp[i].montant) + ' €' : '',
        activeNotesW[i] ? activeNotesW[i].personne : '',
        activeNotesW[i] ? fmt(activeNotesW[i].montant) + ' €' : '',
        bopDisp[i] ? fmt(bopDisp[i].montant) + ' €' : '',
        bkDisp[i] ? fmt(bkDisp[i].montant) + ' €' : '',
      ]));
    }
    rows.push(makeRow([
      'TOTAUX',
      fmt(totalSalaires) + ' €',
      '',
      fmt(totalNotes) + ' €',
      fmt(totalBop) + ' €',
      fmt(totalBk) + ' €',
    ], true));

    const doc = new Document({
      sections: [{
        children: [
          new Paragraph({ text: personne?.nom || key, heading: HeadingLevel.HEADING_1 }),
          new Table({ rows }),
          new Paragraph({ children: [new TextRun({ text: `Total Général: ${fmt(totalGeneral)} €`, bold: true, size: 28 })] }),
        ],
      }],
    });

    const buffer = await Packer.toBuffer(doc);
    saveAs(new Blob([buffer]), `${key}.docx`);
  };

  if (!personne) return <div className="page-container">Chargement...</div>;

  return (
    <div className="page-container">
      {confirmReset && (
        <div className="modal-overlay">
          <div className="modal-box">
            <h3>Réinitialiser {personne.nom}</h3>
            <p>Toutes les fiches (salaires, BOP, BK) seront supprimées. Les notes resteront visibles dans Notes Clients mais plus sur cette fiche. Si le total est négatif, la dette sera reportée à la prochaine période.</p>
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setConfirmReset(false)}>Annuler</button>
              <button className="btn btn-danger" onClick={handleReset}>Réinitialiser</button>
            </div>
          </div>
        </div>
      )}
      {confirmArchive && (
        <div className="modal-overlay">
          <div className="modal-box">
            <h3>Archiver {personne.nom}</h3>
            <p>Déplacer {personne.nom} vers Anciens Serveurs ? Sa dette actuelle sera copiée comme dette de départ. Ses fiches salaire seront supprimées.</p>
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setConfirmArchive(false)}>Annuler</button>
              <button className="btn btn-danger" onClick={() => { archiveToAncienServeur(key); navigate('/anciens-serveurs'); }}>Archiver</button>
            </div>
          </div>
        </div>
      )}
      {confirmSupprimer && (
        <div className="modal-overlay">
          <div className="modal-box">
            <h3>Supprimer {personne.nom}</h3>
            <p>Supprimer {personne.nom} et toutes ses fiches salaire ? (les notes clients ne seront pas supprimées)</p>
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setConfirmSupprimer(false)}>Annuler</button>
              <button className="btn btn-danger" onClick={() => { deletePersonne(key); navigate(-1); }}>Supprimer</button>
            </div>
          </div>
        </div>
      )}
      {confirmValider && (
        <div className="modal-overlay">
          <div className="modal-box">
            <h3>Valider le mois {fmtMois(selectedMois)}</h3>
            <p>Le total de {fmt(totalGeneral)} € sera reporté au mois suivant ({totalGeneral < 0 ? fmt(totalGeneral) : '0,00'} €).</p>
            <div className="modal-actions">
              <button className="btn btn-secondary" onClick={() => setConfirmValider(false)}>Annuler</button>
              <button className="btn btn-primary" onClick={handleValiderMois}>Valider</button>
            </div>
          </div>
        </div>
      )}

      {/* Dette initiale */}
      {dette < 0 && !showDetteEdit && (
        <div style={{ background: '#fef2f2', color: '#dc2626', padding: '8px 16px', borderRadius: 8, marginBottom: 12, fontSize: 13, fontWeight: 600, borderLeft: '4px solid #dc2626', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Report période précédente : {fmt(dette)} €</span>
          <button
            className="btn btn-secondary"
            style={{ fontSize: 11, padding: '2px 8px', marginLeft: 10 }}
            onClick={() => { setDetteInput(String(dette)); setShowDetteEdit(true); }}
          >Modifier</button>
        </div>
      )}
      {dette === 0 && !showDetteEdit && (
        <div style={{ marginBottom: 12 }}>
          <button
            className="btn btn-secondary"
            style={{ fontSize: 12, padding: '4px 12px', color: '#6b7280' }}
            onClick={() => { setDetteInput(''); setShowDetteEdit(true); }}
          >+ Dette initiale</button>
        </div>
      )}
      {showDetteEdit && (
        <div style={{ background: '#fef2f2', borderLeft: '4px solid #dc2626', borderRadius: 8, padding: '10px 16px', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#dc2626' }}>Dette initiale :</span>
          <input
            className="input-field"
            type="number"
            placeholder="-100.00"
            value={detteInput}
            onChange={(e) => setDetteInput(e.target.value)}
            style={{ width: 120 }}
          />
          <button
            className="btn btn-danger"
            style={{ fontSize: 12, padding: '4px 12px' }}
            onClick={() => {
              const val = parseFloat(detteInput);
              if (isNaN(val)) return;
              const d = getDettes();
              if (val === 0) { delete d[key]; } else { d[key] = val < 0 ? val : -val; }
              saveDettes(d);
              setDette(getDette(key));
              setShowDetteEdit(false);
            }}
          >✓ Enregistrer</button>
          {dette < 0 && (
            <button
              className="btn btn-secondary"
              style={{ fontSize: 12, padding: '4px 12px' }}
              onClick={() => {
                const d = getDettes();
                delete d[key];
                saveDettes(d);
                setDette(0);
                setShowDetteEdit(false);
              }}
            >Supprimer</button>
          )}
          <button className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 12px' }} onClick={() => setShowDetteEdit(false)}>Annuler</button>
        </div>
      )}

      {msg && (
        <div style={{ background: '#dcfce7', color: '#16a34a', padding: '8px 16px', borderRadius: 8, marginBottom: 12, fontWeight: 600, fontSize: 13 }}>{msg}</div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700 }}>{personne.nom}</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="btn btn-secondary"
            style={{ fontSize: 11, padding: '3px 8px' }}
            onClick={handleToggleMensuel}
            title={isMensuel ? 'Passer en mode standard (réinitialisation)' : 'Passer en mode mensuel (sans réinitialisation)'}
          >{isMensuel ? 'Mode Mensuel ✓' : 'Mode Standard'}</button>
          {isMensuel
            ? <button className="btn btn-primary" style={{ fontSize: 13 }} onClick={() => setConfirmValider(true)}>Valider le mois</button>
            : <button className="btn btn-danger" style={{ fontSize: 13 }} onClick={() => setConfirmReset(true)}>Réinitialiser</button>
          }
          <button className="btn btn-primary" onClick={handlePrint}>Imprimer</button>
          <button className="btn btn-secondary" onClick={exportPDF}>Export PDF</button>
          <button className="btn btn-secondary" onClick={exportWord}>Export Word</button>
          <button className="btn btn-secondary" style={{ fontSize: 13 }} onClick={() => setConfirmArchive(true)} title="Archiver en ancien serveur">👴</button>
          <button className="btn btn-danger" style={{ fontSize: 13 }} onClick={() => setConfirmSupprimer(true)} title="Supprimer la personne">✕</button>
        </div>
      </div>

      {isMensuel && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {moisList.map((m) => (
              <button
                key={m}
                onClick={() => setSelectedMois(m)}
                style={{
                  padding: '4px 12px', borderRadius: 20, fontSize: 12, cursor: 'pointer', border: 'none',
                  background: m === selectedMois ? '#2563eb' : '#e5e7eb',
                  color: m === selectedMois ? '#fff' : '#374151',
                  fontWeight: m === selectedMois ? 700 : 400,
                }}
              >{fmtMois(m)}</button>
            ))}
          </div>
        </div>
      )}

      {/* Salaires */}
      <div className="card">
        <div className="card-title">Salaires</div>
        {salairesDisp.length === 0 && <div style={{ color: '#9ca3af', fontSize: 13 }}>Aucun salaire</div>}
        {salairesDisp.map((f) => (
          <div key={f.id} className="row-hover nota-row">
            <span style={{ flex: 1, color: '#6b7280', fontSize: 13 }}>{fmtDate(f.date)}</span>
            <span style={{ fontWeight: 600 }}>{fmt(f.montant)} €</span>
            <button className="delete-btn" onClick={() => handleDeleteFiche(f.id)}>✕</button>
          </div>
        ))}
        <div style={{ marginTop: 10, fontWeight: 700, color: '#2563eb' }}>
          Total salaires : {fmt(totalSalaires)} €
        </div>
      </div>

      {/* Notes clients */}
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div className="card-title" style={{ marginBottom: 0 }}>Notes clients reçues</div>
          <button className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setShowAnnulees(!showAnnulees)}>
            {showAnnulees ? 'Masquer annulées' : 'Voir annulées'}
          </button>
        </div>
        {notesRecuesDisp.filter((n) => !rembNoteIds.has(n.id) && (n.rembourse || (!n.annulee || showAnnulees))).length === 0 && (
          <div style={{ color: '#9ca3af', fontSize: 13 }}>Aucune note</div>
        )}
        {notesRecuesDisp.filter((n) => !rembNoteIds.has(n.id) && (n.rembourse || (!n.annulee || showAnnulees))).map((n) => {
          const isCase1 = n.rembourse;
          return (
            <div key={n.id} className="row-hover nota-row" style={{ opacity: n.annulee && !isCase1 ? 0.5 : 1 }}>
              <span style={{ flex: 1, fontSize: 13, textDecoration: isCase1 ? 'line-through' : 'none', color: isCase1 ? '#6b7280' : 'inherit' }}>
                {n.personne} → nous ({n.date ? n.date.substring(5, 7) + '/' + n.date.substring(2, 4) : ''})
                {n.annulee && !isCase1 && <span style={{ marginLeft: 8, fontSize: 11, color: '#dc2626' }}>annulée</span>}
                {isCase1 && <span style={{ marginLeft: 8, fontSize: 11, color: '#2563eb', fontWeight: 600 }}>remboursée{n.rembourseDate ? ' ' + n.rembourseDate.split('-').reverse().join('/') : ''}</span>}
              </span>
              <span style={{ fontWeight: 600, color: isCase1 ? '#6b7280' : (n.montant < 0 ? '#dc2626' : '#16a34a'), textDecoration: isCase1 ? 'line-through' : 'none' }}>{fmt(n.montant)} €</span>
              {isCase1
                ? <button className="btn btn-secondary" style={{ marginLeft: 8, padding: '2px 8px', fontSize: 11 }} title="Annuler le remboursement" onClick={() => handleAnnulerRemboursement(n.id)}>↩</button>
                : <button className="delete-btn" onClick={() => handleHideNote(n.id)}>✕</button>
              }
            </div>
          );
        })}
        <div style={{ marginTop: 10, fontWeight: 700, color: totalNotes >= 0 ? '#16a34a' : '#dc2626' }}>
          Total notes : {fmt(totalNotes)} €
        </div>
      </div>

      {/* Notes remboursées — Cas 2 : crédit issu d'un remboursement d'une note de session passée */}
      {rembDisp.length > 0 && (
        <div className="card" style={{ borderLeft: '4px solid #2563eb' }}>
          <div className="card-title" style={{ color: '#2563eb' }}>Remboursements reçus</div>
          {rembDisp.map((f) => (
            <div key={f.id} className="row-hover nota-row">
              <span style={{ flex: 1, fontSize: 13 }}>
                {f.notePersonne}
                <span style={{ marginLeft: 8, fontSize: 11, color: '#2563eb', fontWeight: 600 }}>
                  {f.noteDate ? f.noteDate.split('-').reverse().join('/') : ''} — remb. {f.date ? f.date.split('-').reverse().join('/') : ''}
                </span>
              </span>
              <span style={{ fontWeight: 600, color: '#2563eb' }}>+{fmt(Math.abs(f.montant))} €</span>
              <button className="btn btn-secondary" style={{ marginLeft: 8, padding: '2px 8px', fontSize: 11 }} title="Annuler le remboursement" onClick={() => handleAnnulerRemboursement(f.noteId)}>↩</button>
            </div>
          ))}
          <div style={{ marginTop: 10, fontWeight: 700, color: '#2563eb' }}>
            Total remboursements : {fmt(totalRemb)} €
          </div>
        </div>
      )}

      {/* BOP */}
      <div className="card" style={{ borderLeft: '4px solid #dc2626' }}>
        <div className="card-title" style={{ color: '#dc2626' }}>Pour BOP</div>
        {bopDisp.length === 0 && <div style={{ color: '#9ca3af', fontSize: 13 }}>Aucune entrée</div>}
        {bopDisp.map((f) => (
          <div key={f.id} className="row-hover nota-row">
            <span style={{ flex: 1, color: '#6b7280', fontSize: 13 }}>{fmtDate(f.date)}</span>
            <span style={{ fontWeight: 600, color: '#dc2626' }}>{fmt(f.montant)} €</span>
            <button className="delete-btn" onClick={() => handleDeleteFiche(f.id)}>✕</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input
            className="input-field"
            type="number"
            placeholder="Montant BOP..."
            value={bopInput}
            onChange={(e) => setBopInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddBop()}
            style={{ flex: 1 }}
          />
          <button className="btn btn-danger" onClick={handleAddBop}>+</button>
        </div>
        <div style={{ marginTop: 10, fontWeight: 700, color: '#dc2626' }}>
          Total BOP : {fmt(totalBop)} €
        </div>
        <div style={{ marginTop: 10, borderTop: '1px dashed #fca5a5', paddingTop: 10 }}>
          <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 6 }}>BOP total (cumulatif) :</div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              className="input-field"
              type="number"
              placeholder={bopGlobal ? String(bopGlobal) : '0'}
              value={bopGlobalInput}
              onChange={(e) => setBopGlobalInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { setBopGlobal(key, parseFloat(bopGlobalInput)); setBopGlobalInput(''); load(); } }}
              style={{ flex: 1 }}
            />
            <button
              className="btn btn-danger"
              onClick={() => { setBopGlobal(key, parseFloat(bopGlobalInput)); setBopGlobalInput(''); load(); }}
            >✓</button>
          </div>
          {bopGlobal !== 0 && (
            <div style={{ marginTop: 6, fontWeight: 700, color: '#dc2626', fontSize: 13 }}>
              BOP total : {fmt(bopGlobal)} €
            </div>
          )}
        </div>
      </div>

      {/* BK */}
      <div className="card" style={{ borderLeft: '4px solid #ea580c' }}>
        <div className="card-title" style={{ color: '#ea580c' }}>Pour BK</div>
        {bkDisp.length === 0 && <div style={{ color: '#9ca3af', fontSize: 13 }}>Aucune entrée</div>}
        {bkDisp.map((f) => (
          <div key={f.id} className="row-hover nota-row">
            <span style={{ flex: 1, color: '#6b7280', fontSize: 13 }}>{fmtDate(f.date)}</span>
            <span style={{ fontWeight: 600, color: '#ea580c' }}>{fmt(f.montant)} €</span>
            <button className="delete-btn" onClick={() => handleDeleteFiche(f.id)}>✕</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input
            className="input-field"
            type="number"
            placeholder="Montant BK..."
            value={bkInput}
            onChange={(e) => setBkInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddBk()}
            style={{ flex: 1 }}
          />
          <button className="btn" style={{ background: '#ea580c', color: 'white' }} onClick={handleAddBk}>+</button>
        </div>
        <div style={{ marginTop: 10, fontWeight: 700, color: '#ea580c' }}>
          Total BK : {fmt(totalBk)} €
        </div>
      </div>

      {isMensuel && (
        <div style={{
          background: reportDuMoisPrecedent < 0 ? '#fef2f2' : '#f0fdf4',
          color: reportDuMoisPrecedent < 0 ? '#dc2626' : '#16a34a',
          borderLeft: `4px solid ${reportDuMoisPrecedent < 0 ? '#dc2626' : '#16a34a'}`,
          padding: '8px 16px', borderRadius: 8, marginBottom: 12, fontSize: 13, fontWeight: 600,
        }}>
          Report du mois précédent : {fmt(reportDuMoisPrecedent)} €
        </div>
      )}

      {/* Total Général */}
      <div className="blue-total" style={{ fontSize: 18, padding: '16px 20px' }}>
        Total {isMensuel ? fmtMois(selectedMois) : 'Général'} : {fmt(totalGeneral)} €
        <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>
          {fmt(totalSalaires)} (sal.) + {fmt(totalNotes)} (notes){totalRemb > 0 ? ` + ${fmt(totalRemb)} (remb.)` : ''} - {fmt(totalBop)} (BOP) - {fmt(totalBk)} (BK)
          {reportDuMoisPrecedent !== 0 && ` + ${fmt(reportDuMoisPrecedent)} (report)`}
        </div>
      </div>
    </div>
  );
}
