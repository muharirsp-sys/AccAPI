/*
 * Tujuan: Hasil simulasi satu publikasi promo: aturan yang akan terbentuk, uji dengan faktur nyata, dan yang ditolak. SATU tampilan untuk pengaju dan pemeriksa.
 * Caller: ./LangkahGerbang.tsx, app/(dashboard)/persetujuan-promo. Dependensi: components/fiori/core, lib/promo-ui, lib/summary-simulation (tipe).
 * Main Functions: HasilSimulasi. Side Effects: tidak ada.
 */
import { MessageStrip, StatusBadge } from "@/components/fiori/core";
import { BEBAN, bebanDari, manfaat, tgl } from "@/lib/promo-ui";
import type { Simulation } from "@/lib/summary-simulation";
import { KOSONG } from "@/lib/tampil";

export default function HasilSimulasi({ s }: { s: Simulation }) {
    return (
        <>
            {s.warnings.map((w) => <MessageStrip key={w} tone="warn">{w}</MessageStrip>)}
            {s.notes.length > 0 && <MessageStrip tone="info" title="Catatan:"><ul style={{ margin: "4px 0 0", paddingLeft: "1rem" }}>{s.notes.map((n) => <li key={n}>{n}</li>)}</ul></MessageStrip>}
            <div className="fi-kcards">
                <div className="fi-kc"><span>Akan jadi aturan</span><b>{s.ruleCount}</b><small>{s.groups.length} ketentuan berbeda</small></div>
                <div className="fi-kc"><span>Diuji dengan faktur nyata</span><b>{s.trial.lines}</b><small>{s.trial.explained} potongan sesuai aturan</small></div>
                <div className="fi-kc" data-tone={s.trial.unexplained.length ? "warn" : undefined}><span>Potongan belum dikenali</span><b>{s.trial.unexplained.length}</b><small>{s.trial.noDiscount} baris memang tanpa potongan</small></div>
            </div>
            {s.groups.length > 0 && (
                <div className="fi-tablescroll"><table className="fi-table"><caption className="sr-only">Aturan hasil simulasi</caption>
                    <thead><tr>{["Kelompok", "Potongan", "Beban", "Minimum", "Periode", "Berlaku untuk", "Barang"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                    <tbody>{s.groups.map((g, i) => (
                        <tr key={i}>
                            <td>{g.promoGroup}</td>
                            <td className="fi-tnum">{manfaat(g.benefitType, g.benefitValue)}<span className="fi-sub">tingkat {g.tierNo}</span></td>
                            <td><StatusBadge tone={BEBAN[bebanDari(g.benefitBeban)].tone}>{BEBAN[bebanDari(g.benefitBeban)].label}</StatusBadge></td>
                            <td className="fi-tnum">{Number(g.triggerQty) > 0 && g.triggerUnit !== "SEMUA" ? `${Number(g.triggerQty).toLocaleString("id-ID")} ${g.triggerUnit}` : "tanpa minimum"}</td>
                            <td className="fi-small">{tgl(g.periodStart)} – {tgl(g.periodEnd)}</td>
                            <td className="fi-small">{g.channel || "semua channel"}{g.outletList && <span className="fi-sub">{g.outletListMode === "EXCLUDE" ? "kecuali" : "hanya"} {g.outletList}</span>}</td>
                            <td className="fi-tnum">{g.itemCodes.length || KOSONG}</td>
                        </tr>))}</tbody>
                </table></div>
            )}
            {s.refused.length > 0 && <MessageStrip tone="warn" title={`${s.refused.length} program ditolak:`}><ul style={{ margin: "4px 0 0", paddingLeft: "1rem" }}>{s.refused.map((r) => <li key={r}>{r}</li>)}</ul></MessageStrip>}
            {s.trial.unexplained.length > 0 && (
                <details className="fi-small"><summary style={{ cursor: "pointer" }}>{s.trial.unexplained.length} baris faktur berpotongan yang belum dikenali aturan ini</summary>
                    <ul style={{ paddingLeft: "1rem" }}>{s.trial.unexplained.slice(0, 30).map((u, i) => <li key={i}><span className="fi-mono">{u.soNo}</span> {u.itemCode}: {u.reason}</li>)}</ul>
                </details>
            )}
        </>
    );
}
