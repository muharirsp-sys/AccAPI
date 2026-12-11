/*
 * Tujuan: Form Tagihan (owner 11 Des 2026) di layar Incaso: per salesman, nota belum lunas yang dibawa hari itu (disusun otomatis dari toko rute
 *   pagi itu), hasil tiap nota dari kunjungan (tertagih / tidak / tidak dikunjungi), sisa sekarang, tandai nota fisik kembali, buang/pulihkan,
 *   tambah nota lewat nomornya, lengkapi dari rute (nota baru hari ini; yang dibuang tetap dibuang), dan cetak form per salesman.
 * Caller: ./TagihanKunjungan.tsx (bagian "Form Tagihan").
 * Dependensi: GET/POST /api/form-kontrol/tagihan/form, components/fiori/{core,interactive}, lib/form-kontrol/constants (labelAlasanTagih),
 *   lib/promo-ui (rupiah), lib/tampil (KOSONG, sebabHttp, tanggalWita, waktuWita), lib/rekapan-nota/ui (tanggalPanjang).
 * Main Functions: FormTagihan (default).
 * Side Effects: HTTP baca/tulis form tagihan; window.print untuk satu form (CSS cetak menyembunyikan selain lembar form).
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { Button, ListItem, MessageStrip, ResponsiveTable, StatusBadge, type Column } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { labelAlasanTagih } from "@/lib/form-kontrol/constants";
import { rupiah } from "@/lib/promo-ui";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { KOSONG, sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";

type Hasil = { hasil: "tertagih"; nominal: number } | { hasil: "tidak_tertagih"; alasan: string }
    | { hasil: "tidak_dibayar" | "tidak_dicatat" | "tidak_dikunjungi" };
type NotaForm = {
    formId: number; fakturId: number; nomor: string; custCode: string; custName: string | null; principle: string; tanggalFaktur: string | null;
    jatuhTempo: string | null; nilai: number; sisa: number; sumber: "otomatis" | "tambahan"; ditambahOleh: string | null;
    dibuangPada: string | null; dibuangOleh: string | null; kembaliPada: string | null; kembaliOleh: string | null; hasil: Hasil; sisaSekarang: number | null;
};
type Form = { formId: number; salesCode: string; salesName: string; dibuatPada: string; dibuatOleh: string; nota: NotaForm[] };
type Jawaban = { form: Form[]; bolehUbah: boolean; hariIni: string };

function LabelHasil({ h, hariIni }: { h: Hasil; hariIni: boolean }) {
    switch (h.hasil) {
        case "tertagih": return <StatusBadge tone="pos">Tertagih {rupiah(h.nominal)}</StatusBadge>;
        case "tidak_tertagih": return <StatusBadge tone="neg" wrap>Tidak tertagih · {labelAlasanTagih(h.alasan)}</StatusBadge>;
        case "tidak_dibayar": return <StatusBadge tone="warn" wrap>Dikunjungi, nota ini tidak dibayar</StatusBadge>;
        case "tidak_dicatat": return <StatusBadge tone="warn" wrap>Dikunjungi, hasil tagih tidak dicatat</StatusBadge>;
        default: return <StatusBadge tone="neu">{hariIni ? "Belum dikunjungi" : "Tidak dikunjungi"}</StatusBadge>;
    }
}

export default function FormTagihan({ tanggal }: { tanggal: string }) {
    const loader = useCallback(async (): Promise<Load<Jawaban>> => {
        try {
            const r = await fetch(`/api/form-kontrol/tagihan/form?${new URLSearchParams({ tanggal })}`, { credentials: "include", cache: "no-store" });
            const d = await r.json().catch(() => null) as (Jawaban & { ok?: boolean; error?: string }) | null;
            if (r.ok && d?.ok && Array.isArray(d.form)) return { status: "siap", data: { form: d.form, bolehUbah: d.bolehUbah === true, hariIni: d.hariIni } };
            return { status: "galat", error: d?.error ?? `Form tagihan gagal dimuat. ${sebabHttp(r.status)}` };
        } catch {
            return { status: "galat", error: `Form tagihan gagal dimuat. ${sebabHttp(0)}` };
        }
    }, [tanggal]);
    const [load, muatUlang] = useLoad(loader);
    const [sibuk, setSibuk] = useState<string | null>(null);
    const [galat, setGalat] = useState("");
    const [tambahKe, setTambahKe] = useState("");
    const [nomorBaru, setNomorBaru] = useState("");
    const [cetak, setCetak] = useState<Form | null>(null);
    // Cetak sesudah lembar form ter-render (satu form; CSS cetak menyembunyikan sisanya), lalu lembar dilepas.
    useEffect(() => {
        if (!cetak) return;
        const t = setTimeout(() => { window.print(); setCetak(null); }, 50);
        return () => clearTimeout(t);
    }, [cetak]);

    async function kirim(kunci: string, isi: Record<string, unknown>) {
        setSibuk(kunci); setGalat("");
        try {
            const r = await fetch("/api/form-kontrol/tagihan/form", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ tanggal, ...isi }) });
            const d = await r.json().catch(() => null) as { ok?: boolean; error?: string } | null;
            if (!r.ok || !d?.ok) { setGalat(d?.error ?? `Perubahan belum tersimpan. ${sebabHttp(r.status)}`); return false; }
            muatUlang();
            return true;
        } catch {
            setGalat(`Perubahan belum tersimpan. ${sebabHttp(0)}`);
            return false;
        } finally { setSibuk(null); }
    }

    const data = load.data;
    if (!data) {
        return load.status === "galat"
            ? <MessageStrip tone="neg" title="Form tagihan gagal dimuat.">{load.error} <Button variant="tertiary" onClick={muatUlang}>Coba lagi</Button></MessageStrip>
            : <p className="fi-small fi-subtle" role="status">Memuat form tagihan…</p>;
    }
    const hariIni = tanggal === data.hariIni;
    const aktif = (f: Form) => f.nota.filter((n) => !n.dibuangPada);
    const semua = data.form.flatMap(aktif);
    const total = (xs: NotaForm[], f: (n: NotaForm) => number) => xs.reduce((a, n) => a + f(n), 0);
    const tertagih = (n: NotaForm) => (n.hasil.hasil === "tertagih" ? n.hasil.nominal : 0);

    return (
        <div className="grid gap-3">
            <style>{`@media print { body * { visibility: hidden !important; } .fk-cetak, .fk-cetak * { visibility: visible !important; }
                .fk-cetak { position: absolute; inset: 0 auto auto 0; width: 100%; padding: 12mm; font-size: 11pt; color: #000; background: #fff; }
                .fk-cetak table { width: 100%; border-collapse: collapse; } .fk-cetak th, .fk-cetak td { border: 1px solid #000; padding: 4px 6px; text-align: left; }
                .fk-cetak .angka { text-align: right; } } @media screen { .fk-cetak { display: none; } }`}</style>
            <p className="fi-small" role="status">
                {data.form.length === 0 ? (hariIni ? "Belum ada salesman dengan rute JKS hari ini." : `Tidak ada Form Tagihan pada ${tanggalPanjang(tanggal)}.`)
                    : <>{data.form.length} salesman · {semua.length} nota · sisa {rupiah(total(semua, (n) => Number(n.sisa)))} · tertagih {rupiah(total(semua, tertagih))}
                        {" "}· {semua.filter((n) => n.kembaliPada).length} nota kembali</>}
            </p>
            {!data.bolehUbah && data.form.length > 0 && <MessageStrip tone="info" title="Baca-saja.">Mengubah form hanya untuk Admin Incaso dan Admin Sales.</MessageStrip>}
            {galat && <MessageStrip tone="neg" title="Gagal menyimpan." onClose={() => setGalat("")}>{galat}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {data.form.map((f) => {
                const a = aktif(f);
                const kolom: Column<NotaForm>[] = [
                    { key: "toko", header: "Toko", cell: (n) => <><b>{n.custName ?? n.custCode}</b><div className="fi-small fi-subtle"><span className="fi-mono">{n.custCode}</span> · {n.principle}</div></> },
                    { key: "nota", header: "Nota", cell: (n) => <><span className="fi-mono">{n.nomor}</span>
                        <div className="fi-small fi-subtle">{n.tanggalFaktur ? tanggalWita(n.tanggalFaktur) : KOSONG}{n.jatuhTempo ? ` · jatuh tempo ${tanggalWita(n.jatuhTempo)}` : ""}
                            {n.sumber === "tambahan" ? ` · ditambah ${n.ditambahOleh ?? ""}` : ""}</div></> },
                    { key: "sisa", header: "Sisa", align: "end", cell: (n) => <span className="fi-tnum">{rupiah(Number(n.sisa))}
                        {n.sisaSekarang === 0 ? <div><StatusBadge tone="info">Lunas di Accurate</StatusBadge></div>
                            : n.sisaSekarang !== null && Math.abs(n.sisaSekarang - Number(n.sisa)) > 0.5 ? <div className="fi-small fi-subtle">sekarang {rupiah(n.sisaSekarang)}</div> : null}</span> },
                    { key: "hasil", header: "Hasil", cell: (n) => n.dibuangPada ? <StatusBadge tone="neu" wrap>Dibuang {n.dibuangOleh ?? ""} {waktuWita(n.dibuangPada)}</StatusBadge>
                        : <LabelHasil h={n.hasil} hariIni={hariIni} /> },
                    { key: "kembali", header: "Nota kembali", secondary: true, cell: (n) => n.dibuangPada ? KOSONG : n.kembaliPada
                        ? <span className="fi-small">Kembali {waktuWita(n.kembaliPada)} · {n.kembaliOleh}{data.bolehUbah && <> <Button variant="tertiary" busy={sibuk === `k${f.formId}-${n.fakturId}`}
                            onClick={() => void kirim(`k${f.formId}-${n.fakturId}`, { formId: f.formId, fakturId: n.fakturId, aksi: "batal_kembali" })}>Batal</Button></>}</span>
                        : data.bolehUbah ? <Button busy={sibuk === `k${f.formId}-${n.fakturId}`}
                            onClick={() => void kirim(`k${f.formId}-${n.fakturId}`, { formId: f.formId, fakturId: n.fakturId, aksi: "kembali" })}>Tandai kembali</Button> : "Belum" },
                    ...(data.bolehUbah ? [{ key: "aksi", header: "Ubah form", secondary: true, cell: (n: NotaForm) => (
                        <Button variant="tertiary" busy={sibuk === `b${f.formId}-${n.fakturId}`}
                            onClick={() => void kirim(`b${f.formId}-${n.fakturId}`, { formId: f.formId, fakturId: n.fakturId, aksi: n.dibuangPada ? "pulihkan" : "buang" })}>
                            {n.dibuangPada ? "Pulihkan" : "Buang"}</Button>) }] : []),
                ];
                return (
                    <ResponsiveTable<NotaForm> key={f.formId} title={`${f.salesName} (${f.salesCode})`} count={a.length} columns={kolom} rows={f.nota}
                        rowKey={(n) => String(n.fakturId)}
                        actions={<div className="flex flex-wrap items-end gap-2">
                            <span className="fi-small fi-tnum">Sisa {rupiah(total(a, (n) => Number(n.sisa)))} · tertagih {rupiah(total(a, tertagih))}</span>
                            {data.bolehUbah && hariIni && <Button variant="tertiary" busy={sibuk === `l${f.formId}`}
                                onClick={() => void kirim(`l${f.formId}`, { formId: f.formId, aksi: "lengkapi" })}>Lengkapi dari rute</Button>}
                            <Button icon={<Printer className="fi-icon" aria-hidden />} disabled={a.length === 0} onClick={() => setCetak(f)}>Cetak</Button>
                        </div>}
                        mobileItem={(n) => <ListItem title={n.custName ?? n.custCode} doc={n.nomor} amount={rupiah(Number(n.sisa))}
                            badge={n.dibuangPada ? <StatusBadge tone="neu">Dibuang</StatusBadge> : <LabelHasil h={n.hasil} hariIni={hariIni} />}
                            meta={<>{n.principle}{n.kembaliPada ? ` · nota kembali ${waktuWita(n.kembaliPada)}` : ""}{n.sisaSekarang === 0 ? " · lunas di Accurate" : ""}</>} />}
                        empty={{ title: "Tidak ada nota belum lunas", message: "Toko rute salesman ini tidak punya nota belum lunas saat form disusun." }} />
                );
            })}
            {data.bolehUbah && hariIni && data.form.length > 0 && (
                <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
                    e.preventDefault();
                    const formId = Number(tambahKe || data.form[0].formId);
                    if (nomorBaru.trim()) void kirim("tambah", { formId, aksi: "tambah", nomor: nomorBaru.trim() }).then((ok) => ok && setNomorBaru(""));
                }}>
                    <FormField label="Tambah nota ke form">
                        {(a) => <select {...a} className="fi-input" value={tambahKe || String(data.form[0].formId)} onChange={(e) => setTambahKe(e.target.value)}>
                            {data.form.map((f) => <option key={f.formId} value={f.formId}>{f.salesName} ({f.salesCode})</option>)}
                        </select>}
                    </FormField>
                    <FormField label="Nomor nota">
                        {(a) => <input {...a} className="fi-input fi-mono" placeholder="INV/…" value={nomorBaru} onChange={(e) => setNomorBaru(e.target.value)} />}
                    </FormField>
                    <Button type="submit" busy={sibuk === "tambah"} disabled={!nomorBaru.trim()} disabledReason="Isi nomor nota">Tambah</Button>
                    <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Muat ulang</Button>
                </form>
            )}
            {cetak && (
                <div className="fk-cetak" aria-hidden>
                    <h1 style={{ fontSize: "14pt", margin: "0 0 4px" }}>FORM TAGIHAN</h1>
                    <p style={{ margin: "0 0 8px" }}>Salesman: {cetak.salesName} ({cetak.salesCode}) · Tanggal: {tanggalPanjang(tanggal)}</p>
                    <table>
                        <thead><tr><th>No</th><th>Toko</th><th>Nota</th><th>Jatuh tempo</th><th className="angka">Sisa</th><th>Tertagih</th><th>Paraf toko</th></tr></thead>
                        <tbody>
                            {aktif(cetak).map((n, i) => (
                                <tr key={n.fakturId}><td>{i + 1}</td><td>{n.custName ?? n.custCode} ({n.custCode})</td><td>{n.nomor}</td>
                                    <td>{n.jatuhTempo ? tanggalWita(n.jatuhTempo) : ""}</td><td className="angka">{rupiah(Number(n.sisa))}</td><td /><td /></tr>
                            ))}
                            <tr><td colSpan={4}><b>Total</b></td><td className="angka"><b>{rupiah(total(aktif(cetak), (n) => Number(n.sisa)))}</b></td><td /><td /></tr>
                        </tbody>
                    </table>
                    <p style={{ marginTop: "16mm", display: "flex", justifyContent: "space-between" }}>
                        <span>Diserahkan Incaso: ____________________</span><span>Diterima salesman: ____________________</span>
                    </p>
                </div>
            )}
        </div>
    );
}
