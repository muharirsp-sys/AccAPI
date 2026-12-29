/*
 * Tujuan: Tiga baris Value, AO, EC bulan berjalan terhadap target, dipakai Beranda Sales dan kartu Pencapaian supaya bunyi dan angkanya sama.
 * Caller: ../BerandaSales.tsx, ./Pencapaian.tsx. Dependensi: lib/kpi-sales, lib/promo-ui, lib/rekapan-nota/ui, components/fiori/core. Main Functions: BarisTarget, TargetRingkas. Side Effects: tidak ada.
 */
import { StatusBadge, type Tone } from "@/components/fiori/core";
import type { TargetBulan } from "@/lib/form-kontrol/beranda-sales";
import { LABEL_STATUS, teksSampai, type Kpi, type Status } from "@/lib/kpi-sales";
import { rupiah } from "@/lib/promo-ui";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";

const NADA_STATUS: Record<Status, Tone> = { sesuai: "pos", perhatian: "warn", tertinggal: "neg", belum: "neu" };
const LABEL_KPI: Record<Kpi, string> = { value: "Value", ao: "AO", ec: "EC" };
const angka = (k: Kpi, n: number) => (k === "value" ? rupiah(n) : `${n.toLocaleString("id-ID")} ${k === "ao" ? "toko" : "kunjungan"}`);

export function BarisTarget({ target: d }: { target: TargetBulan }) {
    return (
        <>
            {(["value", "ao", "ec"] as const).map((k) => {
                const t = d.target[k], l = d.laju[k];
                return (
                    <div key={k} className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                            <b>{LABEL_KPI[k]}</b>
                            <span className="fi-small fi-tnum" style={{ display: "block" }}>{angka(k, d.nyata[k])}{t === null ? ", target belum diisi" : ` dari ${angka(k, t)}${d.targetJks ? " (target JKS)" : ""}`}</span>
                        </div>
                        <StatusBadge tone={NADA_STATUS[d.status[k]]}>{l === null ? LABEL_STATUS.belum : `${LABEL_STATUS[d.status[k]]}, ${l.toLocaleString("id-ID")}%`}</StatusBadge>
                    </div>
                );
            })}
            <p className="fi-small fi-muted" style={{ margin: 0 }}>{teksSampai(d, tanggalPendek)}. Bukan hitungan insentif.</p>
        </>
    );
}

/** Bentuk padat untuk kartu screenshot: Value satu baris penuh, AO dan EC bersebelahan. Angka dan nadanya sama dengan BarisTarget. */
export function TargetRingkas({ target: d }: { target: TargetBulan }) {
    return (
        <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2" style={{ margin: 0 }}>
                {(["value", "ao", "ec"] as const).map((k) => {
                    const t = d.target[k], l = d.laju[k];
                    return (
                        <div key={k} className="grid min-w-0" style={k === "value" ? { gridColumn: "1 / -1" } : undefined}>
                            <dt className="fi-caption flex items-center justify-between gap-2">{LABEL_KPI[k]} bulan ini{l !== null && <StatusBadge tone={NADA_STATUS[d.status[k]]}>{k === "value" ? `${LABEL_STATUS[d.status[k]]}, ` : ""}{l.toLocaleString("id-ID")}%</StatusBadge>}</dt>
                            <dd className="fi-small fi-tnum" style={{ margin: 0 }}><b>{angka(k, d.nyata[k])}</b>{t === null ? "" : ` dari ${angka(k, t)}`}</dd>
                        </div>
                    );
                })}
            </dl>
            <p className="fi-caption" style={{ margin: 0 }}>{d.target.value === null ? "Target bulan ini belum diisi." : `Persen dibanding ${d.targetJks ? "target JKS" : "target"} sampai hari kerja ${d.hari.lewat} dari ${d.hari.total}.`}</p>
        </>
    );
}
