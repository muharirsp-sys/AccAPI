/*
 * Tujuan: Kasus selisih Kasir (P0.4 tahap 3C, owner 22 Des 2026; Q123): daftar bernomor KASUS-YYYY-NNNNN dengan status, penanggung jawab
 *   (Admin Incaso / Finance), nominal, angka saat kasus dibuat, bukti transfer, dan riwayat. Penanggung jawab menambah catatan atau
 *   menyelesaikan beralasan (≥ 15 huruf); yang lain melihat saja. Kasus yang angkanya sudah cocok selesai sendiri (server).
 * Caller: app/(dashboard)/kasus-kasir/page.tsx.
 * Dependensi: GET/POST /api/kasir/kasus, ../kasir/bersama (kirimKasir, format, label), components/fiori.
 * Main Functions: KasusKasir (default), DialogTindak.
 * Side Effects: fetch; POST tindakan (satu per klik, jawaban tidak pasti = muat ulang tanpa ulang otomatis).
 */
"use client";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { DaftarKasus } from "@/lib/kasir/kasus-db";
import { KOSONG } from "@/lib/tampil";
import { kirimKasir, LABEL_KASUS, LABEL_PIC, LABEL_STATUS, labelMetode, panjang, rp, tanggalPanjang, waktuWita, type StatusOrang } from "../kasir/bersama";

type Kasus = DaftarKasus["kasus"][number];
type Aksi = "catatan" | "selesai";
const muat = () => baca("/api/kasir/kasus", (j) => j as unknown as DaftarKasus, "Daftar kasus gagal dimuat.");
const siapa = (k: Kasus) => (k.orang ? (k.nama ? `${k.orang} · ${k.nama}` : k.orang) : k.jenis === "tak_teralokasi" || k.jenis === "giro_ditolak" ? "Banyak atau tanpa salesman" : "Tanpa salesman");
const badge = (k: Kasus) => k.selesai ? <StatusBadge tone="pos">{k.riwayat.at(-1)?.jenis === "selesai_otomatis" ? "Selesai otomatis" : "Selesai"}</StatusBadge>
    : k.riwayat.length ? <StatusBadge tone="info">Ditindaklanjuti</StatusBadge> : <StatusBadge tone="warn">Terbuka</StatusBadge>;

export default function KasusKasir({ nomorAwal }: { nomorAwal: string | null }) {
    const [load, muatUlang] = useLoad(useCallback(() => muat(), []));
    const [pilih, setPilih] = useState(nomorAwal);
    const [pic, setPic] = useState<"" | Kasus["pic"]>("");
    // Kasus yang dituju tautan bisa sudah selesai: tampilkan semua status.
    const [status, setStatus] = useState<"terbuka" | "selesai" | "">(nomorAwal ? "" : "terbuka");
    const [aksi, setAksi] = useState<Aksi | null>(null);
    const [kabar, setKabar] = useState<{ tone: "pos" | "warn"; teks: string } | null>(null);
    const d = load.data;
    const semua = d?.kasus ?? [];
    const rows = semua.filter((k) => (!pic || k.pic === pic) && (!status || k.selesai === (status === "selesai")));
    const k = semua.find((x) => x.nomor === pilih) ?? null;

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Kasus Kasir</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Kasus Kasir</h1></div>
            <p>Selisih dari Kasir yang belum tuntas.</p>
            <details><summary>Kapan kasus dianggap selesai</summary><p className="fi-small">Kasus selesai sendiri bila angkanya cocok tanpa ada laporan Sales yang diubah atau pelunasan yang berkurang. Selain itu penanggung jawabnya yang menyelesaikan. Yang dicatat: setoran, posting Accurate, metode atau bank, dan uang tak teralokasi.</p></details>
            <div className="flex flex-wrap items-end gap-3">
                <FormField label="Status">
                    {(a) => (
                        <select {...a} className="fi-input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                            <option value="terbuka">Terbuka</option><option value="selesai">Selesai</option><option value="">Semua</option>
                        </select>
                    )}
                </FormField>
                <FormField label="Penanggung jawab">
                    {(a) => (
                        <select {...a} className="fi-input" value={pic} onChange={(e) => setPic(e.target.value as typeof pic)}>
                            <option value="">Semua</option><option value="incaso">{LABEL_PIC.incaso}</option><option value="finance">{LABEL_PIC.finance}</option>
                        </select>
                    )}
                </FormField>
            </div>
        </header>
    );
    if (!d) {
        return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Daftar kasus belum bisa ditampilkan" message={load.error} onRetry={muatUlang} />
            : <Skeleton rows={6} label="Memuat daftar kasus" />}</div>;
    }
    const daftar = (
        <Section title="Daftar kasus" subtitle={`${rows.length} kasus`}>
            {rows.length === 0 ? <EmptyState title={status === "terbuka" ? "Tidak ada kasus terbuka" : "Tidak ada kasus"} message="Kasus dibuat saat Kasir menutup hari, atau bila setoran belum diinput ke Accurate sampai hari kerja berikutnya 20.00 WITA." /> : (
                <ul aria-label="Daftar kasus" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                    {rows.map((x) => (
                        <li key={x.id}><ListItem current={x.nomor === pilih} onClick={() => setPilih(x.nomor)} doc={x.nomor} amount={rp(x.nominal)}
                            title={`${LABEL_KASUS[x.jenis]} · ${siapa(x)}`} meta={`${tanggalPanjang(x.tanggal)} · ${LABEL_PIC[x.pic]}`} badge={badge(x)} /></li>
                    ))}
                </ul>
            )}
            {status !== "terbuka" && semua.filter((x) => x.selesai).length >= d.selesaiMaks && <p className="fi-small fi-muted px-3 pb-3">Hanya {d.selesaiMaks} kasus selesai terbaru yang ditampilkan.</p>}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone={kabar.tone} onClose={() => setKabar(null)}>{kabar.teks}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.{" "}
                <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Coba lagi</button></MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={k ? <Detail k={k} onAksi={setAksi} />
                : <EmptyState title={pilih ? `${pilih} tidak ada di daftar` : "Pilih kasus di daftar"} message="Angka saat kasus dibuat, bukti, dan riwayat tindak lanjut tampil di sini." />}
                detailOpen={k !== null} onBack={() => setPilih(null)} listLabel="Daftar kasus" detailLabel="Rincian kasus" />
            {k && aksi && <DialogTindak k={k} aksi={aksi} onTutup={() => setAksi(null)} onKabar={(x) => { setAksi(null); setKabar(x); muatUlang(); }} onBerubah={muatUlang} />}
        </div>
    );
}

/** Isi rincian (jsonb dari lib/kasir/kasus rincianBaris / ember) -> pasangan label. */
function angkaAwal(k: Kasus): Array<[string, ReactNode]> {
    const r = k.rincian as Record<string, unknown>;
    const teks = (x: unknown) => (typeof x === "string" ? x : null);
    if (k.jenis === "tak_teralokasi") {
        return [["Pelunasan", teks(r.nomor) ?? KOSONG], ["Metode", labelMetode(teks(r.metode) ?? "")], ["Nilai pelunasan", rp(teks(r.chequeAmount))]];
    }
    if (k.jenis === "giro_ditolak") {
        const p = (r.pelunasan ?? []) as { id: number; nomor: string; nilai: string; faktur: { nomor: string; nilai: string; pelanggan: string | null }[] }[];
        return [["Giro", <Link key="g" href={`/giro?event=${encodeURIComponent(String(r.eventId ?? ""))}`}>{teks(r.giro) ?? KOSONG}</Link>],
            ["Jatuh tempo", teks(r.jatuhTempo) ? tanggalPanjang(teks(r.jatuhTempo)!) : KOSONG],
            ...(r.nominalPasti === false ? [["Nilai", "Jumlah dari catatan beberapa giro sekaligus; nilai per giro tidak tercatat"] as [string, ReactNode]] : []),
            ["Batalkan di Accurate", p.length ? p.map((x) => <span key={x.id} style={{ display: "block" }}>{x.nomor} {rp(x.nilai)}: {x.faktur.map((f) => `${f.nomor}${f.pelanggan ? ` ${f.pelanggan}` : ""} ${rp(f.nilai)}`).join(", ") || "tanpa faktur"}</span>)
                : "Belum ada pelunasan"]];
    }
    const per = (x: unknown) => Object.entries((x ?? {}) as Record<string, string>).filter(([, v]) => Number(v)).map(([m, v]) => `${labelMetodeAtauCara(m)} ${rp(v)}`).join(" · ");
    const bank = (r.bank ?? {}) as Record<string, unknown>;
    const baris = (total: unknown, metode: unknown, b: unknown, kosong: string) => (teks(total) === null ? kosong : [rp(teks(total)), per(metode), per(b)].filter(Boolean).join(" · "));
    return [
        ["Laporan Sales", baris(r.laporan, r.laporanPerMetode, bank.laporan, "tanpa laporan")],
        ["Setoran Kasir", baris(r.setoran, r.setoranPerMetode, bank.setoran, "belum setor")],
        ["Pelunasan Incaso", baris(r.pelunasan, r.pelunasanPerMetode, bank.pelunasan, KOSONG)],
        ["Status saat itu", LABEL_STATUS[r.status as StatusOrang]?.label ?? KOSONG],
    ];
}
const CARA: Record<string, string> = { tunai: "Tunai", transfer: "Transfer", giro: "Giro", CASH_OTHER: "Tunai", BANK_TRANSFER: "Transfer", BANK_CHEQUE: "Giro" };
const labelMetodeAtauCara = (m: string) => CARA[m] ?? m;

function Detail({ k, onAksi }: { k: Kasus; onAksi: (a: Aksi) => void }) {
    const penjelasan = typeof k.rincian.penjelasan === "string" ? k.rincian.penjelasan : null;
    const alasan = k.selesai ? undefined : k.bolehTindak ? undefined : `Kasus ini ditindak ${LABEL_PIC[k.pic]}. Akun Anda hanya bisa melihatnya.`;
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{k.nomor}</h2>{badge(k)}</div>
                <dl className="fi-attrs">
                    <div><dt>Jenis</dt><dd>{LABEL_KASUS[k.jenis]}</dd></div>
                    <div><dt>Nominal</dt><dd>{rp(k.nominal)}</dd></div>
                    <div><dt>Salesman</dt><dd>{siapa(k)}</dd></div>
                    <div><dt>{k.jenis === "giro_ditolak" ? "Tanggal ditolak" : "Tanggal Kasir"}</dt><dd>{tanggalPanjang(k.tanggal)}</dd></div>
                    <div><dt>Penanggung jawab</dt><dd>{LABEL_PIC[k.pic]}</dd></div>
                </dl>
            </header>
            <div className="grid gap-3 px-3">
                <Section title="Angka saat kasus dibuat" subtitle={`${waktuWita(k.dibuatPada)} WITA oleh ${k.dibuatOleh}`}>
                    <div className="fi-sect-in grid gap-2">
                        <KeyValues align="start" items={[...angkaAwal(k), ...(penjelasan ? [[k.jenis === "giro_ditolak" ? "Alasan ditolak" : "Penjelasan Kasir", `“${penjelasan}”`] as [string, ReactNode]] : []),
                            ...(k.bukti.length ? [["Bukti transfer", k.bukti.map((b, i) => (
                                <span key={b.url}>{i > 0 && " · "}<a href={b.url} target="_blank" rel="noopener noreferrer">{b.bank ?? "Transfer"} {rp(b.transfer)}</a></span>))] as [string, ReactNode]] : [])]} />
                    </div>
                </Section>
                <Section title="Riwayat" subtitle={`${k.riwayat.length}`}>
                    <div className="fi-sect-in grid gap-2">
                        {k.riwayat.length === 0 ? <p className="fi-small fi-muted">Belum ada tindak lanjut.</p> : (
                            <ul className="fi-berkas" aria-label="Riwayat kasus">
                                {k.riwayat.map((e) => <li key={e.id} className="fi-small"><b>{e.jenis === "catatan" ? "Catatan" : e.jenis === "selesai" ? "Diselesaikan" : "Selesai otomatis"}</b> · {e.alasan} · {e.oleh}, {waktuWita(e.pada)} WITA</li>)}
                            </ul>
                        )}
                        {!k.selesai && (
                            <div className="fi-btnrow">
                                <Button variant="primary" disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => onAksi("selesai")}>Selesaikan…</Button>
                                <Button disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => onAksi("catatan")}>Tambah catatan…</Button>
                            </div>
                        )}
                        {alasan && <p className="fi-small fi-why">{alasan}</p>}
                    </div>
                </Section>
            </div>
        </div>
    );
}

function DialogTindak({ k, aksi, onTutup, onKabar, onBerubah }: { k: Kasus; aksi: Aksi; onTutup: () => void;
    onKabar: (x: { tone: "pos" | "warn"; teks: string }) => void; onBerubah: () => void }) {
    const [teks, setTeks] = useState("");
    useUnsavedGuard(teks.trim() !== "");
    const n = panjang(teks);
    async function simpan() {
        const j = await kirimKasir("/api/kasir/kasus", { id: k.id, aksi, alasan: teks.trim() });
        if (j.jenis === "ok") return onKabar({ tone: "pos", teks: aksi === "selesai" ? `${k.nomor} diselesaikan.` : `Catatan ${k.nomor} tersimpan.` });
        if (j.jenis === "ragu") return onKabar({ tone: "warn", teks: `Hasil untuk ${k.nomor} belum pasti; daftar dimuat ulang. Periksa riwayatnya sebelum mengulang.` });
        if (j.http === 409) onBerubah();
        throw new Error(j.pesan);
    }
    return (
        <ConfirmDialog open onClose={onTutup} tag={k.nomor} title={aksi === "selesai" ? `Selesaikan ${k.nomor}?` : `Tambah catatan ${k.nomor}`}
            description={aksi === "selesai" ? "Pakai bila selisih sudah dibereskan tetapi angkanya memang tidak akan cocok sendiri. Alasan tersimpan dan tidak bisa diubah." : undefined}
            confirmLabel={aksi === "selesai" ? "Selesaikan kasus" : "Simpan catatan"} alasanTerlihat onConfirm={simpan}
            confirmDisabled={n < 15 ? "Penjelasan minimal 15 karakter" : n > 1000 ? "Penjelasan maksimal 1000 karakter" : undefined}
            facts={[["Jenis", LABEL_KASUS[k.jenis]], ["Salesman", siapa(k)], ["Nominal", rp(k.nominal)]]}>
            <FormField label="Penjelasan" required help={`Minimal 15, maksimal 1000 karakter (${n}).`}>
                {(a) => <textarea {...a} className="fi-input" value={teks} onChange={(e) => setTeks(e.target.value)} />}
            </FormField>
        </ConfirmDialog>
    );
}
