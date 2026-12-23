/*
 * Tujuan: Penutupan harian bertingkat (P0.4 tahap 4B; owner Q124, Q277, Q580, Q584, Q1090): daftar hari kerja terakhir (dan tanggal lama yang tertunda) dan, per hari, kelima bagian dengan yang
 *   masih menahan, perubahan sejak selesai, pengajuan pengecualian, serta riwayat. Tombol mengikuti `aksi` dari server; server memeriksa ulang.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/tutup-hari, lib/kasir/tutup-hari (label), ../kasir/bersama (kirimKasir, format), components/fiori.
 * Main Functions: TutupHari (default), Rincian, BagianHari, DialogTindak. Side Effects: HTTP (satu POST per klik; jawaban tidak pasti = muat ulang tanpa ulang otomatis).
 */
"use client";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { LABEL_BAGIAN, LABEL_STATUS_BAGIAN, PERNYATAAN, PJ_BAGIAN, type AksiBagian, type Bagian, type Pengecualian } from "@/lib/kasir/tutup-hari";
import type { DaftarTutupHari, TutupHariRinci } from "@/lib/kasir/tutup-hari-db";
import { KOSONG } from "@/lib/tampil";
import { kirimKasir, panjang, rp, tanggalPanjang, waktuWita } from "../kasir/bersama";

type BagianRinci = TutupHariRinci["bagian"][number];
type SyaratRinci = BagianRinci["syarat"][number];
type Kabar = { tone: "pos" | "warn"; teks: string };
const UL = { listStyle: "none", padding: 0, margin: 0 } as const, MIN = 15, MAKS = 1000;
const jam = (iso: string) => `${waktuWita(iso)} WITA`;

export default function TutupHari({ tanggalAwal }: { tanggalAwal: string | null }) {
    const [load, muatUlang] = useLoad(useCallback(() => baca("/api/tutup-hari", (j) => j as unknown as DaftarTutupHari, "Daftar penutupan hari gagal dimuat."), []));
    const [pilih, setPilih] = useState(tanggalAwal), [kabar, setKabar] = useState<Kabar | null>(null), [putaran, setPutaran] = useState(0);
    const d = load.data;
    const buka = (t: string | null) => { setPilih(t); setKabar(null); window.history.replaceState(null, "", t ? `/tutup-hari?tanggal=${t}` : "/tutup-hari"); };
    const berubah = (k: Kabar | null) => { if (k) setKabar(k); setPutaran((n) => n + 1); muatUlang(); };

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Jejak halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Penutupan Hari</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Penutupan Hari</h1></div>
            <p>Satu hari ditutup lima bagian: Sales, Kasir, Incaso, Finance, dan Accounting. Tiap bagian selesai sendiri-sendiri; yang belum selesai menampilkan apa yang menahannya.</p>
            <div className="flex flex-wrap items-end gap-3"><FormField label="Buka tanggal lain">
                {(a) => <input {...a} className="fi-input" type="date" max={d?.hariIni} value={pilih ?? ""} onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && (!d || e.target.value <= d.hariIni)) buka(e.target.value); }} />}
            </FormField></div>
        </header>
    );
    const daftar = !d ? (load.status === "galat" ? <ErrorState title="Daftar hari belum bisa ditampilkan" message={load.error} onRetry={muatUlang} /> : <Skeleton rows={6} label="Memuat daftar hari" />) : (
        <Section title="Hari kerja terakhir dan yang tertunda" subtitle={d.jumlah ? `${d.jumlah} bagian menunggu Anda` : "Tidak ada yang menunggu Anda"}>
            <ul aria-label="Hari kerja terakhir dan yang tertunda" style={UL}>
                {d.hari.map((h) => {
                    const belum = h.bagian.filter((b) => !b.selesai), telat = belum.some((b) => b.terlambat), target = h.bagian.filter((b) => b.lewatTarget);
                    return (
                        <li key={h.tanggal}><ListItem current={h.tanggal === pilih} onClick={() => buka(h.tanggal)} doc={`${tanggalPanjang(h.tanggal)}${h.tanggal === d.hariIni ? " (hari ini)" : ""}`}
                            title={belum.length ? `Belum selesai: ${belum.map((b) => LABEL_BAGIAN[b.bagian]).join(", ")}` : target.length ? `Target pengecualian lewat: ${target.map((b) => LABEL_BAGIAN[b.bagian]).join(", ")}` : "Kelima bagian selesai"}
                            meta={h.tugas.length ? `Menunggu Anda: ${h.tugas.map((b) => LABEL_BAGIAN[b]).join(", ")}` : `${5 - belum.length} dari 5 bagian selesai`}
                            badge={<StatusBadge tone={h.tugas.length ? "warn" : telat || target.length ? "neg" : belum.length ? "info" : "pos"}>{h.tugas.length ? "Perlu Anda" : telat ? "Lewat tenggat" : target.length ? "Lewat target" : belum.length ? "Berjalan" : "Selesai"}</StatusBadge>} /></li>
                    );
                })}
            </ul>
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone={kabar.tone} onClose={() => setKabar(null)}>{kabar.teks}</MessageStrip>}
            {d && load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang daftar.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={pilih ? <Rincian key={pilih} tanggal={pilih} putaran={putaran} onBerubah={berubah} />
                : <EmptyState title="Pilih hari di daftar" message="Keadaan kelima bagian, yang menahannya, dan riwayatnya tampil di sini." />}
                detailOpen={pilih !== null} onBack={() => buka(null)} listLabel="Daftar hari" detailLabel="Rincian hari" />
        </div>
    );
}

function Rincian({ tanggal, putaran, onBerubah }: { tanggal: string; putaran: number; onBerubah: (k: Kabar | null) => void }) {
    const [load, muatUlang] = useLoad(useCallback(() => { void putaran; return baca(`/api/tutup-hari?tanggal=${tanggal}`, (j) => j as unknown as TutupHariRinci, "Rincian hari gagal dimuat."); }, [tanggal, putaran]), { pertahankan: true });
    const [dialog, setDialog] = useState<{ b: BagianRinci; aksi: AksiBagian } | null>(null);
    const d = load.data;
    if (!d) return load.status === "galat" ? <ErrorState title="Rincian hari belum bisa ditampilkan" message={load.error} onRetry={muatUlang} /> : <Skeleton rows={8} label="Memuat rincian hari" />;
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)" }}>{tanggalPanjang(d.tanggal)}</h2></div>
            </header>
            <div className="grid gap-3 px-3">
                {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                {!d.terkunci && <MessageStrip tone="info" title="Hari ini masih berjalan.">Bagian baru bisa dinyatakan selesai sesudah Kasir menutup hari atau sesudah 20.00 WITA.</MessageStrip>}
                {d.terkunci && !d.lengkap && <MessageStrip tone="warn" title="Pelunasan Accurate belum terbaca lengkap.">Angka yang bergantung padanya tampil “Belum terbaca”, bukan nol. {d.bukaKasir ? <Link href={`/kasir?tanggal=${d.tanggal}`}>Segarkan di layar Kasir</Link> : "Minta Kasir atau OM menyegarkannya di layar Kasir"}.</MessageStrip>}
                {d.bagian.map((b) => <BagianHari key={b.bagian} b={b} bank={b.bagian === "finance" ? d.bank : []} onAksi={(aksi) => setDialog({ b, aksi })} />)}
                <Section title="Riwayat" subtitle={`${d.riwayat.length}`}>
                    {d.riwayat.length === 0 ? <p className="fi-small fi-muted px-3 pb-3">Belum ada tindakan untuk hari ini.</p> : (
                        <ul className="fi-berkas" aria-label="Riwayat penutupan">
                            {d.riwayat.map((e) => (
                                <li key={e.id} className="fi-small"><div><b>{LABEL_BAGIAN[e.bagian]}: {JEJAK[e.bagian === "kasir" ? `kasir_${e.jenis}` : e.jenis] ?? e.jenis}</b> · {e.oleh}, {jam(e.pada)}{e.alasan && <> · “{e.alasan}”</>}
                                    {e.angka && <div className="fi-muted">Laporan Sales {rp(e.angka.laporan)} · Setoran Kasir {rp(e.angka.setoran)} · Pelunasan Incaso {e.angka.pelunasan === null ? "belum terbaca" : rp(e.angka.pelunasan)}</div>}</div></li>
                            ))}
                        </ul>
                    )}
                </Section>
            </div>
            {dialog && <DialogTindak tanggal={d.tanggal} hariIni={d.hariIni} b={dialog.b} aksi={dialog.aksi} onTutup={() => setDialog(null)} onSelesai={(k) => { setDialog(null); onBerubah(k); }} onBasi={() => onBerubah(null)} />}
        </div>
    );
}
const JEJAK: Record<string, string> = { selesai: "dinyatakan selesai", ajukan: "pengecualian diajukan", setuju: "pengecualian disetujui", tolak: "pengajuan ditolak atau ditarik", buka: "pernyataan selesai dibatalkan",
    kasir_tutup: "hari ditutup", kasir_kunci: "terkunci otomatis 20.00", kasir_buka: "hari dibuka kembali", kasir_ajukan: "minta dibuka kembali", kasir_tolak: "permintaan buka ditolak atau ditarik" };

const TOMBOL: Record<AksiBagian, (b: Bagian, milikSendiri: boolean) => string> = {
    selesai: (b) => `Nyatakan ${LABEL_BAGIAN[b]} selesai…`, ajukan: (b) => (b === "kasir" ? "Minta dibuka kembali…" : "Ajukan pengecualian…"),
    setuju: (b) => (b === "kasir" ? "Buka kembali hari ini…" : "Setujui pengecualian…"), tolak: (_, m) => (m ? "Tarik pengajuan…" : "Tolak…"), buka: () => "Batalkan selesai…",
};
/** Bagi pengaju, "tolak" berarti menarik pengajuannya sendiri. */
const milikSendiri = (b: BagianRinci) => b.pengajuan?.sendiri === true;

function BagianHari({ b, bank, onAksi }: { b: BagianRinci; bank: TutupHariRinci["bank"]; onAksi: (a: AksiBagian) => void }) {
    const s = LABEL_STATUS_BAGIAN[b.status], beres = (b.status === "selesai" || b.status === "pengecualian") && !b.perubahan.length;
    const syarat = <ul className="fi-berkas" aria-label={`Syarat ${LABEL_BAGIAN[b.bagian]}`}>{b.syarat.map((x) => <Syarat key={x.kunci} s={x} />)}</ul>;
    return (
        <Section title={LABEL_BAGIAN[b.bagian]} subtitle={`${PJ_BAGIAN[b.bagian]} · tenggat ${jam(b.tenggat)}`}
            actions={<StatusBadge tone={b.perubahan.length ? "warn" : s.tone} wrap>{b.perubahan.length ? "Berubah sejak selesai" : s.label}</StatusBadge>}>
            {(b.perubahan.length > 0 || (b.terlambat && !beres)) && <div className="fi-sect-in">
                {b.terlambat && !beres && <p className="fi-small fi-why">Lewat tenggat.</p>}
                {b.perubahan.length > 0 && <MessageStrip tone="warn" title="Berubah sejak dinyatakan selesai.">
                    <ul style={{ margin: 0, paddingLeft: 18 }}>{b.perubahan.map((p) => <li key={p.label}>{p.label}: {nilai(p.sebelum, p.uang)} menjadi {nilai(p.sesudah, p.uang)}</li>)}</ul></MessageStrip>}
            </div>}
            {b.pengajuan && <div className="fi-sect-in">
                <MessageStrip tone="info" title={b.bagian === "kasir" ? "Kasir minta hari ini dibuka kembali." : "Pengecualian menunggu persetujuan OM atau Admin."}>“{b.pengajuan.alasan}” {b.pengajuan.oleh}, {jam(b.pengajuan.pada)}</MessageStrip>
                {b.pengajuan.pengecualian && <Isi p={b.pengajuan.pengecualian} />}
            </div>}
            {b.berlaku && <div className="fi-sect-in">{b.lewatTarget && <MessageStrip tone="warn" title="Target selesainya sudah lewat.">Bereskan yang tersisa, atau ajukan pengecualian lagi dengan target baru.</MessageStrip>}
                <p className="fi-small">Pengecualian yang disetujui. Kasus dan tagihannya tetap berjalan.</p><Isi p={b.berlaku} /></div>}
            {beres ? <details className="px-4 pb-3"><summary className="fi-small">Syarat yang diperiksa</summary>{syarat}</details> : syarat}
            {bank.length > 0 && <BankHari bank={bank} />}
            {b.aksi.length > 0 && <div className="fi-sect-in"><div className="fi-btnrow">
                {b.aksi.map((a) => <Button key={a} variant={a === "selesai" || a === "setuju" ? "primary" : undefined} onClick={() => onAksi(a)}>{TOMBOL[a](b.bagian, milikSendiri(b))}</Button>)}
            </div></div>}
        </Section>
    );
}
const nilai = (x: string | null, uang: boolean) => (x === null ? "belum terbaca" : uang ? rp(x) : Number(x).toLocaleString("id-ID"));

function Syarat({ s }: { s: SyaratRinci }) {
    return (
        <li>
            <div className="fi-berkas-head">
                <b>{s.label}</b>
                <StatusBadge tone={s.jumlah === 0 ? "pos" : s.jumlah === null ? "neu" : "warn"}>{s.jumlah === 0 ? "Terpenuhi" : s.jumlah === null ? "Belum terbaca" : `${s.jumlah.toLocaleString("id-ID")} ${s.satuan}`}</StatusBadge>
                {s.jumlah !== 0 && s.nilai !== null && Number(s.nilai) > 0 && <span className="fi-tnum">{rp(s.nilai)}</span>}
                {s.jumlah !== 0 && s.tautan && <Link className="fi-small" href={s.tautan}>{LAYAR[s.tautan.split("?")[0]] ?? "Buka layarnya"}</Link>}
            </div>
            {s.jumlah !== 0 && (s.rincian.length === 1 ? <p className="fi-small fi-muted">{baris(s.rincian[0])}</p> : s.rincian.length > 1 && (
                <details><summary className="fi-small">Lihat {s.rincian.length.toLocaleString("id-ID")} rincian{s.rincian.length < s.jumlahRincian ? ` pertama dari ${s.jumlahRincian.toLocaleString("id-ID")}` : ""}</summary>
                    <ul className="fi-small" style={{ margin: 0, paddingLeft: 18 }}>{s.rincian.map((r, i) => <li key={i}>{baris(r)}</li>)}</ul></details>
            ))}
        </li>
    );
}
const baris = (r: SyaratRinci["rincian"][number]) => `${r.teks}${r.nilai === null ? "" : `, ${rp(r.nilai)}`}`;
const LAYAR: Record<string, string> = { "/kasir": "Buka Kasir", "/kasus-kasir": "Buka Kasus Kasir", "/tagihan-kunjungan": "Buka Tagihan Kunjungan" };

const Isi = ({ p }: { p: Pengecualian }) => <KeyValues align="start" items={[["Risiko", p.risiko], ["Bukti", p.bukti], ["Penanggung jawab", p.penanggungJawab], ["Tindak lanjut", p.tindakLanjut], ["Target selesai", tanggalPanjang(p.target)]]} />;

function BankHari({ bank }: { bank: TutupHariRinci["bank"] }) {
    const angka = (t: string | null) => (t === null ? KOSONG : Number(t).toLocaleString("id-ID", { maximumFractionDigits: 2 }));
    return (
        <div className="fi-sect-in">
            <p className="fi-small">Transfer yang tercatat hari ini per bank, untuk dicocokkan dengan mutasi bank.</p>
            <div className="overflow-x-auto max-sm:[--cell-px:8px]" tabIndex={0} role="region" aria-label="Tabel transfer per bank">
                <table className="fi-table" aria-label="Transfer per bank">
                    <thead><tr><th scope="col">Bank</th>{["Sales", "Kasir", "Incaso"].map((x) => <th key={x} scope="col" style={{ textAlign: "end" }}>{x}</th>)}</tr></thead>
                    <tbody>{bank.map((x) => <tr key={x.bank}><th scope="row">{x.bank}</th>{[x.laporan, x.setoran, x.pelunasan].map((n, i) => <td key={i} className="fi-tnum" style={{ textAlign: "end" }}>{angka(n)}</td>)}</tr>)}</tbody>
                </table>
            </div>
        </div>
    );
}

const ISIAN: [Exclude<keyof Pengecualian, "target">, string, number, string][] = [["risiko", "Risiko", 5, "Apa yang bisa terjadi bila ini tidak segera dibereskan."], ["bukti", "Bukti", 3, "Nomor atau letak buktinya."],
    ["penanggungJawab", "Penanggung jawab", 3, "Orang yang membereskan."], ["tindakLanjut", "Tindak lanjut", 10, "Langkah berikutnya."]];
const JUDUL: Record<AksiBagian, (b: Bagian, m: boolean) => [judul: string, tombol: string, kabar: string, keterangan?: string]> = {
    selesai: (b) => [`Nyatakan ${LABEL_BAGIAN[b]} selesai?`, "Nyatakan selesai", `${LABEL_BAGIAN[b]} dinyatakan selesai.`, "Angka saat ini disimpan. Bila sesudahnya berubah, bagian ini ditandai berubah sejak selesai."],
    ajukan: (b) => (b === "kasir" ? ["Minta hari ini dibuka kembali?", "Kirim permintaan", "Permintaan buka kembali terkirim ke OM dan Admin.", "OM atau Admin yang membuka kembali. Laporan sebelum dan sesudahnya tersimpan."]
        : [`Ajukan pengecualian ${LABEL_BAGIAN[b]}?`, "Ajukan", "Pengecualian terkirim ke OM dan Admin.", "OM atau Admin lain yang memutuskan. Kasus dan tagihan yang tersisa tetap berjalan."]),
    setuju: (b) => (b === "kasir" ? ["Buka kembali hari ini untuk Kasir?", "Buka kembali", "Hari dibuka kembali untuk Kasir.", "Kasir bisa mencatat setoran lagi sampai 20.00 WITA berikutnya, lalu menutup ulang."]
        : [`Setujui pengecualian ${LABEL_BAGIAN[b]}?`, "Setujui", `Pengecualian ${LABEL_BAGIAN[b]} disetujui.`, "Bagian ini menjadi selesai dengan pengecualian. Yang tersisa tetap harus dibereskan."]),
    tolak: (b, m) => (m ? ["Tarik pengajuan ini?", "Tarik pengajuan", "Pengajuan ditarik."] : [`Tolak pengajuan ${LABEL_BAGIAN[b]}?`, "Tolak", `Pengajuan ${LABEL_BAGIAN[b]} ditolak.`]),
    buka: (b) => [`Batalkan selesai ${LABEL_BAGIAN[b]}?`, "Batalkan selesai", `${LABEL_BAGIAN[b]} dibuka kembali.`, "Bagian ini kembali belum selesai. Pernyataan lama tetap ada di riwayat."],
};

/** `b` = keadaan yang dilihat saat dialog dibuka; bila angkanya berubah, server menolak dan petugas membuka dialog lagi dari angka baru. */
function DialogTindak({ tanggal, hariIni, b, aksi, onTutup, onSelesai, onBasi }: { tanggal: string; hariIni: string; b: BagianRinci; aksi: AksiBagian; onTutup: () => void; onSelesai: (k: Kabar) => void; onBasi: () => void }) {
    const [alasan, setAlasan] = useState(""), [setuju, setSetuju] = useState(false), [isi, setIsi] = useState<Pengecualian>({ risiko: "", bukti: "", penanggungJawab: "", tindakLanjut: "", target: "" });
    const [judul, tombol, kabar, keterangan] = JUDUL[aksi](b.bagian, milikSendiri(b));
    const lengkap = aksi === "ajukan" && b.bagian !== "kasir", perluAlasan = aksi === "ajukan" || aksi === "tolak" || aksi === "buka";
    useUnsavedGuard(alasan.trim() !== "" || Object.values(isi).some((x) => x.trim() !== ""));
    const kurang = aksi === "selesai" && !setuju ? "Centang pernyataannya dulu" : perluAlasan && panjang(alasan) < MIN ? `Alasan minimal ${MIN} karakter` : panjang(alasan) > MAKS ? `Alasan maksimal ${MAKS} karakter`
        : lengkap ? ISIAN.filter(([k, , min]) => panjang(isi[k]) < min).map(([, label, min]) => `${label} minimal ${min} karakter`)[0] ?? (isi.target ? undefined : "Isi target selesai dulu") : undefined;
    async function simpan() {
        const j = await kirimKasir("/api/tutup-hari", { tanggal, bagian: b.bagian, aksi, sidik: b.sidik, alasan: alasan.trim(), pernyataan: setuju, ...(lengkap ? { pengecualian: isi } : {}) });
        if (j.jenis === "ok") return onSelesai({ tone: "pos", teks: kabar });
        if (j.jenis === "ragu") return onSelesai({ tone: "warn", teks: "Hasilnya belum pasti; data dimuat ulang. Periksa riwayatnya sebelum mengulang." });
        if (j.http === 409) onBasi();
        throw new Error(j.pesan);
    }
    const sisa = b.syarat.filter((s) => s.jumlah !== 0).map((s): [string, ReactNode] => [s.label, s.jumlah === null ? "Belum terbaca" : `${s.jumlah} ${s.satuan}${s.nilai !== null && Number(s.nilai) > 0 ? `, ${rp(s.nilai)}` : ""}`]);
    return (
        <ConfirmDialog open onClose={onTutup} tag={tanggalPanjang(tanggal)} title={judul} description={keterangan} confirmLabel={tombol} tone={aksi === "tolak" || aksi === "buka" ? "negative" : "primary"} onConfirm={simpan} confirmDisabled={kurang}
            facts={b.bagian === "kasir" ? undefined : sisa} factsAlign="start">
            {aksi === "selesai" && b.bagian in PERNYATAAN && <label className="fi-check"><input type="checkbox" checked={setuju} onChange={(e) => setSetuju(e.target.checked)} />{PERNYATAAN[b.bagian as keyof typeof PERNYATAAN]}</label>}
            {b.pengajuan && <p>“{b.pengajuan.alasan}” {b.pengajuan.oleh}</p>}
            {b.pengajuan?.pengecualian && <Isi p={b.pengajuan.pengecualian} />}
            {perluAlasan && <FormField label="Alasan" required help={`Minimal ${MIN} karakter (${panjang(alasan)}). Tersimpan dan tidak bisa diubah.`}>{(a) => <textarea {...a} className="fi-input" value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>}
            {lengkap && ISIAN.map(([k, label, , bantu]) => <FormField key={k} label={label} required help={bantu}>{(a) => <input {...a} className="fi-input" maxLength={MAKS} value={isi[k]} onChange={(e) => setIsi({ ...isi, [k]: e.target.value })} />}</FormField>)}
            {lengkap && <FormField label="Target selesai" required>{(a) => <input {...a} className="fi-input" type="date" min={hariIni} value={isi.target} onChange={(e) => setIsi({ ...isi, target: e.target.value })} />}</FormField>}
        </ConfirmDialog>
    );
}
