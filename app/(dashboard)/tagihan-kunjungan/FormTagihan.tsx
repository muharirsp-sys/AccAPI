/*
 * Tujuan: Form Tagihan (owner 11 Des 2026) di layar Incaso: per salesman, nota belum lunas yang dibawa hari itu (disusun otomatis dari toko rute
 *   pagi itu), hasil tiap nota dari kunjungan (tertagih / tidak / tidak dikunjungi), sisa sekarang, tandai nota fisik kembali, buang/pulihkan,
 *   tambah nota lewat nomornya, lengkapi dari rute (nota baru hari ini; yang dibuang tetap dibuang), dan cetak form per salesman.
 * Caller: ./TagihanKunjungan.tsx (bagian "Form Tagihan").
 * Owner 26 Des 2026: tiap Incaso memegang sales yang berbeda. `pilih` + `cari` menyaring per NOTA (toko khusus bisa dipegang Incaso lain daripada salesnya);
 *   PDF dan "Tandai semua kembali" hanya untuk nota yang tampil.
 * Dependensi: GET/POST /api/form-kontrol/tagihan/form, components/fiori/{core,interactive}, lib/form-kontrol/constants (labelAlasanTagih),
 *   lib/promo-ui (rupiah), lib/tampil (KOSONG, sebabHttp, tanggalWita, waktuWita), lib/rekapan-nota/ui (tanggalPanjang).
 * Main Functions: FormTagihan (default).
 * Side Effects: HTTP baca/tulis form tagihan; PDF per Sales, dua arsip untuk daftar pendek.
 * P0.3 (owner 21 Des 2026): nota rebutan (diklaim rute beberapa salesman tanpa salesman faktur di antaranya) tidak dibawa siapa pun sampai
 *   Incaso memilih di "Nota rebutan menunggu keputusan" (= Pulihkan di form salesman yang dipilih).
 * P0.3 butir 2 (owner 21 Des 2026, aturan (a)): nota tetap dipegang salesman sampai ditandai kembali — daftar "Nota belum kembali" (dari hari
 *   sebelumnya) + tombol "Tandai semua kembali" per form.
 * Owner 22 Des 2026: jam sisa tagihan terakhir dicocokkan dengan Accurate + jam form disusun tampil di layar dan PDF; peringatan bila tarikan pagi
 *   belum berhasil.
 * Owner 30 Des 2026 (akun Incaso): server sudah menyaring; `tersusun` = form tanggal itu ada walau tidak ada bagian akun ini, `rebutan` = hitungan server.
 * Owner 30 Des 2026 (disiapkan dan dicetak H-1): tanggal mendatang disusun lewat tombol "Siapkan form", bukan otomatis. Yang berubah sesudah form disusun
 *   (lunas, sisa berubah, nota baru, nota dipegang salesman lain) disebut di atas daftar; "Lengkapi semua form" menarik nota baru sekaligus.
 */
"use client";

import { useCallback, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { Button, ListItem, MessageStrip, ResponsiveTable, StatusBadge, type Column, Nama } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { cocokPilihan, type PilihanIncaso } from "@/lib/form-kontrol/incaso";
import { DIBUANG_REBUTAN, labelAlasanTagih, notaRebutanMenunggu } from "@/lib/form-kontrol/constants";
import { rupiah } from "@/lib/promo-ui";
import { tanggalPanjang } from "@/lib/rekapan-nota/ui";
import { KOSONG, hariIniWita, sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";
import { namaSaja } from "@/lib/nama";

type Hasil = { hasil: "tertagih"; nominal: number } | { hasil: "tidak_tertagih"; alasan: string }
    | { hasil: "tidak_dibayar" | "tidak_dicatat" | "tidak_dikunjungi" };
type NotaForm = {
    formId: number; fakturId: number; nomor: string; custCode: string; custName: string | null; principle: string; tanggalFaktur: string | null;
    jatuhTempo: string | null; nilai: number; sisa: number; sumber: "otomatis" | "tambahan"; ditambahOleh: string | null;
    dibuangPada: string | null; dibuangOleh: string | null; kembaliPada: string | null; kembaliOleh: string | null; hasil: Hasil; sisaSekarang: number | null;
    /** P0.4: diterima kunjungan, menunggu posting Incaso (0 = tidak ada). */
    menunggu?: number;
};
type Form = { formId: number; salesCode: string; salesName: string; dibuatPada: string; dibuatOleh: string; nota: NotaForm[] };
/** Nota yang masih dipegang salesman dari form hari sebelumnya (GET `belumKembali`). */
type BelumKembali = { formId: number; fakturId: number; nomor: string; custCode: string; custName: string | null; principle: string; sisa: number;
    sisaSekarang: number; salesCode: string; salesName: string; tanggal: string };
/** Sapuan sisa tagihan terakhir (lib/sync SapuanSisa); `berlaku` = masih cukup baru (server yang menilai). */
type DataTagihan = { sapuan: { mulai: string; selesai: string } | null; berlaku: boolean };
type DipegangLain = { formId: number; fakturId: number; nomor: string; custCode: string; salesCode: string; pemegang: string; sejak: string };
type Jawaban = { form: Form[]; bolehUbah: boolean; hariIni: string; belumKembali: BelumKembali[]; dipegangLain: DipegangLain[]; data: DataTagihan; tersusun: boolean; rebutan?: ReturnType<typeof notaRebutanMenunggu>; tujuanLain?: Pick<Form, "formId" | "salesCode" | "salesName">[] };

function LabelHasil({ h, hariIni }: { h: Hasil; hariIni: boolean }) {
    switch (h.hasil) {
        case "tertagih": return <StatusBadge tone="pos">Tertagih {rupiah(h.nominal)}</StatusBadge>;
        case "tidak_tertagih": return <StatusBadge tone="neg" wrap>Tidak tertagih · {labelAlasanTagih(h.alasan)}</StatusBadge>;
        case "tidak_dibayar": return <StatusBadge tone="warn" wrap>Dikunjungi, nota ini tidak dibayar</StatusBadge>;
        case "tidak_dicatat": return <StatusBadge tone="warn" wrap>Dikunjungi, hasil tagih tidak dicatat</StatusBadge>;
        default: return <StatusBadge tone="neu">{hariIni ? "Belum dikunjungi" : "Tidak dikunjungi"}</StatusBadge>;
    }
}

export default function FormTagihan({ tanggal, pilih, cari, pembagianTerbaca }: { tanggal: string; pilih: PilihanIncaso; cari: (custCode: string | null, salesCode: string) => string | null; /** false = pembagian Incaso gagal dibaca: menandai sekaligus ditahan supaya nota Incaso lain tidak ikut. */ pembagianTerbaca: boolean }) {
    const loader = useCallback(async (): Promise<Load<Jawaban>> => {
        try {
            const r = await fetch(`/api/form-kontrol/tagihan/form?${new URLSearchParams({ tanggal })}`, { credentials: "include", cache: "no-store" });
            const d = await r.json().catch(() => null) as (Jawaban & { ok?: boolean; error?: string }) | null;
            if (r.ok && d?.ok && Array.isArray(d.form)) return { status: "siap", data: { form: d.form, bolehUbah: d.bolehUbah === true, hariIni: d.hariIni,
                belumKembali: Array.isArray(d.belumKembali) ? d.belumKembali : [], dipegangLain: Array.isArray(d.dipegangLain) ? d.dipegangLain : [], data: d.data ?? { sapuan: null, berlaku: false }, tersusun: d.tersusun ?? d.form.length > 0, rebutan: d.rebutan, tujuanLain: d.tujuanLain } };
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
    const [ditambah, setDitambah] = useState("");
    const [dilengkapi, setDilengkapi] = useState<{ formId: number; nomor: string }[] | null>(null);
    const [tanpaRute, setTanpaRute] = useState(false);
    async function unduh(f: Form) {
        setSibuk("pdf-" + f.formId); setGalat("");
        try {
            const { formTagihanPdf } = await import("@/lib/form-kontrol/form-tagihan-pdf");
            const bytes = await formTagihanPdf(f, tanggal, load.data?.data.sapuan, pilih || undefined);
            const a = document.createElement("a");
            a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
            a.download = `Tagihan-${tanggal}-${f.salesCode}-${f.formId}${pilih ? `-${pilih.replace(/[^A-Za-z0-9]+/g, "-")}` : ""}.pdf`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        } catch { setGalat("PDF gagal disiapkan. Muat ulang form dan coba lagi."); }
        finally { setSibuk(""); }
    }

    async function kirim(kunci: string, isi: Record<string, unknown>) {
        setSibuk(kunci); setGalat("");
        try {
            const r = await fetch("/api/form-kontrol/tagihan/form", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ tanggal, ...isi }) });
            const d = await r.json().catch(() => null) as { ok?: boolean; error?: string; ditambah?: unknown } | null;
            if (!r.ok || !d?.ok) { setGalat(d?.error ?? `Perubahan belum tersimpan. ${sebabHttp(r.status)}`); return null; }
            muatUlang();
            return d;
        } catch {
            setGalat(`Perubahan belum tersimpan. ${sebabHttp(0)}`);
            return null;
        } finally { setSibuk(null); }
    }

    const data = load.data;
    if (!data) {
        return load.status === "galat"
            ? <MessageStrip tone="neg" title="Form tagihan gagal dimuat.">{load.error} <Button variant="tertiary" onClick={muatUlang}>Coba lagi</Button></MessageStrip>
            : <p className="fi-small fi-subtle" role="status">Memuat form tagihan…</p>;
    }
    const hariIni = tanggal === data.hariIni, mendatang = tanggal > data.hariIni, bisaUbah = data.bolehUbah && (hariIni || mendatang);
    const aktif = (f: Form) => f.nota.filter((n) => !n.dibuangPada);
    const milik = (n: { custCode: string }, salesCode: string) => cocokPilihan(pilih, cari(n.custCode, salesCode));
    // Form sales yang dipegang Incaso ini, ditambah form sales lain yang memuat nota toko khususnya. `lain` = nota di form itu yang dipegang Incaso lain.
    const form = data.form.map((f) => { const nota = f.nota.filter((n) => milik(n, f.salesCode)); return { ...f, nota, lain: aktif(f).length - nota.filter((n) => !n.dibuangPada).length }; })
        .filter((f) => f.nota.length > 0 || cocokPilihan(pilih, cari(null, f.salesCode)));
    // Nota bisa ditambah ke form salesman mana pun; yang dipegang Incaso ini lebih dulu.
    const tujuan = [...form, ...(data.tujuanLain ?? data.form).filter((f) => !form.some((x) => x.formId === f.formId))];
    // Form besok: nota yang masih dibawa salesman HARI INI wajar belum kembali, jadi cukup disebut jumlahnya; daftarnya untuk hari-hari sebelumnya.
    const belumSemua = data.belumKembali.filter((n) => milik(n, n.salesCode));
    const belumKembali = belumSemua.filter((n) => !mendatang || n.tanggal < data.hariIni), dibawaHariIni = belumSemua.length - belumKembali.length;
    const dipegangLain = data.dipegangLain.filter((n) => milik(n, n.salesCode));
    const semua = form.flatMap(aktif);
    // Beda antara form (yang tercetak) dan keadaan sekarang.
    const lunas = semua.filter((n) => n.sisaSekarang === 0).length;
    const berubah = semua.filter((n) => n.sisaSekarang && Math.abs(n.sisaSekarang - Number(n.sisa)) > 0.5).length;
    const disiapkan = form.map((f) => f.dibuatPada).filter((t) => hariIniWita(new Date(t)) < tanggal).sort()[0];
    const kodeForm = new Map(data.form.map((f) => [f.formId, f.salesName]));
    const total = (xs: NotaForm[], f: (n: NotaForm) => number) => xs.reduce((a, n) => a + f(n), 0);
    const tertagih = (n: NotaForm) => (n.hasil.hasil === "tertagih" ? n.hasil.nominal : 0);
    // Dihitung dari semua form dulu: nota yang sudah dibawa sales Incaso lain bukan rebutan lagi.
    const semuaRebutan = data.rebutan ?? notaRebutanMenunggu(data.form), menunggu = new Set(semuaRebutan.map((r) => r.fakturId));
    const tokoNota = new Map(data.form.flatMap((f) => f.nota.map((n) => [n.fakturId, n.custCode] as const)));
    const rebutan = semuaRebutan.filter((r) => r.pengklaim.some((p) => milik({ custCode: tokoNota.get(r.fakturId) ?? "" }, p.salesCode)));
    const diLuar = ditambah ? data.form.flatMap((f) => f.nota.filter((n) => n.nomor.toUpperCase() === ditambah && !n.dibuangPada && !milik(n, f.salesCode)).map((n) => cari(n.custCode, f.salesCode)))[0] : undefined;
    const labelBuang = (n: NotaForm) => n.dibuangOleh !== DIBUANG_REBUTAN ? `Dibuang ${n.dibuangOleh ?? ""} ${waktuWita(n.dibuangPada)}`
        : menunggu.has(n.fakturId) ? "Nota rebutan, menunggu pilihan Incaso" : "Nota rebutan, dibawa salesman lain";

    return (
        <div className="grid gap-3">

            <p className="fi-small" role="status">
                {!data.tersusun ? (hariIni ? "Belum ada salesman dengan rute JKS hari ini." : mendatang ? `Form Tagihan ${tanggalPanjang(tanggal)} belum disiapkan.` : `Tidak ada Form Tagihan pada ${tanggalPanjang(tanggal)}.`)
                    : form.length === 0 ? `Tidak ada nota yang dipegang ${pilih || "sales yang belum dibagi"} pada ${tanggalPanjang(tanggal)}.`
                    : <>{form.length} salesman · {semua.length} nota · sisa {rupiah(total(semua, (n) => Number(n.sisa)))} · tertagih {rupiah(total(semua, tertagih))}
                        {" "}· {semua.filter((n) => n.kembaliPada).length} nota kembali</>}
                {(hariIni || mendatang) && data.data.berlaku && <><br /><span className="fi-subtle">Data terakhir dicocokkan dengan Accurate {waktuWita(data.data.sapuan?.mulai)} WITA. Sisa = saat form disusun;
                    yang berubah sesudahnya diberi keterangan &quot;sekarang&quot;.</span></>}
            </p>
            {mendatang && !data.tersusun && (data.bolehUbah
                ? <div className="grid justify-items-start gap-2">
                    <p className="fi-small">Form disusun untuk semua salesman dari toko rute hari itu, dengan sisa tagihan saat tombol ditekan. Siapkan sesudah pelunasan hari ini banyak yang masuk supaya angkanya paling baru.</p>
                    <Button variant="primary" busy={sibuk === "siapkan"} onClick={() => { setTanpaRute(false); void kirim("siapkan", { aksi: "siapkan" }).then((d) => setTanpaRute(!!d)); }}>Siapkan form</Button>
                    {tanpaRute && sibuk === null && load.status === "siap" && <MessageStrip tone="warn" title="Tidak ada form yang tersusun.">Tidak ada salesman dengan rute JKS pada {tanggalPanjang(tanggal)}.</MessageStrip>}
                </div>
                : <MessageStrip tone="info" title="Belum disiapkan.">Menyiapkan form hanya untuk Admin Incaso dan Admin Sales.</MessageStrip>)}
            {disiapkan && (hariIni || mendatang) && <MessageStrip tone={lunas || berubah ? "warn" : "info"} title={`Form disiapkan lebih awal, ${waktuWita(disiapkan)} WITA.`}>
                {lunas || berubah ? `Sejak itu ${[lunas && `${lunas} nota lunas`, berubah && `${berubah} nota sisanya berubah`].filter(Boolean).join(" dan ")}; lihat keterangannya di daftar. ` : ""}
                Nota yang terbit atau kembali sesudahnya belum ikut.
                {data.bolehUbah && <> <Button variant="tertiary" busy={sibuk === "lengkapi"} onClick={() => void kirim("lengkapi", { aksi: "lengkapi_semua", formIds: form.map((f) => f.formId) })
                    .then((d) => { if (d) setDilengkapi(Array.isArray(d.ditambah) ? d.ditambah as { formId: number; nomor: string }[] : []); })}>Lengkapi semua form</Button></>}
            </MessageStrip>}
            {dilengkapi && <MessageStrip tone={dilengkapi.length ? "warn" : "info"} title={dilengkapi.length ? `${dilengkapi.length} nota baru ditambahkan.` : "Tidak ada nota baru."} onClose={() => setDilengkapi(null)}>
                {dilengkapi.length > 0 && <>Bila form sudah dicetak, unduh ulang: {[...new Set(dilengkapi.map((x) => x.formId))].map((id) => `${kodeForm.get(id) ?? id} (${dilengkapi.filter((x) => x.formId === id).map((x) => x.nomor).join(", ")})`).join("; ")}.</>}
            </MessageStrip>}
            {mendatang && data.form.length > 0 && dibawaHariIni > 0 && <MessageStrip tone="info" title={`${dibawaHariIni} nota masih dibawa salesman hari ini dan tidak ada di form ini.`}>
                Yang tokonya masuk rute salesman lain baru bisa ikut sesudah ditandai kembali di form {tanggalPanjang(data.hariIni)}, lalu tekan Lengkapi semua form.</MessageStrip>}
            {dipegangLain.length > 0 && <MessageStrip tone="warn" title={`${dipegangLain.length} nota di form ini masih dipegang salesman lain.`}>
                {dipegangLain.map((n) => `${n.nomor} di form ${n.salesCode}, dipegang ${n.pemegang} sejak ${tanggalWita(n.sejak)}`).join("; ")}. Tandai kembali di form sebelumnya, atau buang dari form ini.</MessageStrip>}
            {(hariIni || mendatang) && !data.data.berlaku && <MessageStrip tone="warn" title="Sisa tagihan perlu dicocokkan lagi dengan Accurate.">
                {data.data.sapuan ? `Terakhir dicocokkan ${waktuWita(data.data.sapuan.mulai)} WITA.` : "Belum pernah dicocokkan."} Angka di form bisa tertinggal dari pelunasan terakhir.
            </MessageStrip>}
            {!data.bolehUbah && data.form.length > 0 && <MessageStrip tone="info" title="Hanya bisa dilihat.">Mengubah form hanya untuk Admin Incaso dan Admin Sales.</MessageStrip>}
            {galat && <MessageStrip tone="neg" title="Gagal menyimpan." onClose={() => setGalat("")}>{galat}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {diLuar !== undefined && <MessageStrip tone="info" title={`Nota ${ditambah} sudah ditambahkan.`} onClose={() => setDitambah("")}>Tidak tampil di sini karena {diLuar ? `dipegang ${diLuar}` : "belum dibagi ke Incaso"}.</MessageStrip>}
            {belumKembali.length > 0 && (
                <ResponsiveTable title="Nota belum kembali" count={belumKembali.length} rows={belumKembali} rowKey={(n) => `${n.formId}-${n.fakturId}`}
                    actions={<span className="fi-small">Masih dipegang salesman dari form hari sebelumnya. Salesman lain tidak menerimanya sampai ditandai kembali.</span>}
                    columns={[
                        { key: "toko", header: "Toko", cell: (n) => <><b><Nama>{n.custName ?? n.custCode}</Nama></b><div className="fi-small fi-subtle"><span className="fi-mono">{n.nomor}</span> · {n.principle}</div></> },
                        { key: "pegang", header: "Dipegang", cell: (n) => <>{n.salesName} ({n.salesCode})<div className="fi-small fi-subtle">sejak {tanggalWita(n.tanggal)}</div></> },
                        { key: "sisa", header: "Sisa sekarang", align: "end", cell: (n) => <span className="fi-tnum">{rupiah(n.sisaSekarang)}</span> },
                        ...(data.bolehUbah ? [{ key: "aksi", header: "Nota kembali", cell: (n: BelumKembali) => <Button busy={sibuk === `bk${n.formId}-${n.fakturId}`}
                            onClick={() => void kirim(`bk${n.formId}-${n.fakturId}`, { tanggal: mendatang ? n.tanggal : tanggal, formId: n.formId, fakturId: n.fakturId, aksi: "kembali" })}>Tandai kembali</Button> }] : []),
                    ]}
                    mobileItem={(n) => <ListItem title={n.custName ?? n.custCode} doc={n.nomor} amount={rupiah(n.sisaSekarang)}
                        meta={<span className="grid gap-1.5"><span>Dipegang {n.salesName} sejak {tanggalWita(n.tanggal)}</span>
                            {data.bolehUbah && <span><Button busy={sibuk === `bk${n.formId}-${n.fakturId}`}
                                onClick={() => void kirim(`bk${n.formId}-${n.fakturId}`, { tanggal: mendatang ? n.tanggal : tanggal, formId: n.formId, fakturId: n.fakturId, aksi: "kembali" })}>Tandai kembali</Button></span>}</span>} />}
                    empty={{ title: "Semua nota sudah kembali", message: "" }} />
            )}
            {rebutan.length > 0 && (
                <ResponsiveTable title="Nota rebutan menunggu keputusan" count={rebutan.length} rows={rebutan} rowKey={(r) => String(r.fakturId)}
                    actions={<span className="fi-small">Toko ini ada di rute beberapa salesman dan salesman faktur tidak di antaranya: nota tidak dibawa siapa pun
                        sampai Anda memilih{data.bolehUbah ? "" : " (Admin Incaso)"}.</span>}
                    columns={[
                        { key: "toko", header: "Toko", cell: (r) => <><b><Nama>{r.custName ?? KOSONG}</Nama></b><div className="fi-small fi-subtle fi-mono">{r.nomor}</div></> },
                        { key: "sisa", header: "Sisa", align: "end", cell: (r) => <span className="fi-tnum">{rupiah(r.sisa)}</span> },
                        { key: "pilih", header: "Dibawa oleh", cell: (r) => <span className="flex flex-wrap gap-2">{r.pengklaim.map((p) => data.bolehUbah
                            ? <Button key={p.formId} variant="tertiary" busy={sibuk === `r${p.formId}-${r.fakturId}`}
                                onClick={() => void kirim(`r${p.formId}-${r.fakturId}`, { formId: p.formId, fakturId: r.fakturId, aksi: "pulihkan" })}>{p.salesName} ({p.salesCode})</Button>
                            : <span key={p.formId}>{p.salesName} ({p.salesCode})</span>)}</span> },
                    ]}
                    mobileItem={(r) => <ListItem title={r.custName ?? r.nomor} doc={r.nomor} amount={rupiah(r.sisa)}
                        meta={<span className="flex flex-wrap gap-2">{r.pengklaim.map((p) => data.bolehUbah
                            ? <Button key={p.formId} variant="secondary" busy={sibuk === `r${p.formId}-${r.fakturId}`}
                                onClick={() => void kirim(`r${p.formId}-${r.fakturId}`, { formId: p.formId, fakturId: r.fakturId, aksi: "pulihkan" })}>Bawa oleh {p.salesName}</Button>
                            : <span key={p.formId}><Nama>{p.salesName}</Nama></span>)}</span>} />}
                    empty={{ title: "Tidak ada nota rebutan", message: "" }} />
            )}
            {form.map((f) => {
                const a = aktif(f);
                const kolom: Column<NotaForm>[] = [
                    { key: "toko", header: "Toko", cell: (n) => <><b><Nama tanpaKode>{n.custName ?? n.custCode}</Nama></b><div className="fi-small fi-subtle"><span className="fi-mono">{n.custCode}</span> · {n.principle}</div></> },
                    { key: "nota", header: "Nota", cell: (n) => <><span className="fi-mono">{n.nomor}</span>
                        <div className="fi-small fi-subtle">{n.tanggalFaktur ? tanggalWita(n.tanggalFaktur) : KOSONG}{n.jatuhTempo ? ` · jatuh tempo ${tanggalWita(n.jatuhTempo)}` : ""}
                            {n.ditambahOleh === "Area rute" ? " · Dekat rute, di luar JKS" : n.sumber === "tambahan" ? ` · ditambah ${n.ditambahOleh ?? ""}` : ""}</div></> },
                    { key: "sisa", header: "Sisa", align: "end", cell: (n) => <span className="fi-tnum">{rupiah(Number(n.sisa))}
                        {n.sisaSekarang === 0 ? <div><StatusBadge tone="info">Lunas di Accurate</StatusBadge></div>
                            : n.sisaSekarang !== null && Math.abs(n.sisaSekarang - Number(n.sisa)) > 0.5 ? <div className="fi-small fi-subtle">sekarang {rupiah(n.sisaSekarang)}</div> : null}
                        {n.menunggu ? <div className="fi-small">diterima {rupiah(n.menunggu)}, menunggu posting</div> : null}</span> },
                    { key: "hasil", header: "Hasil", cell: (n) => n.dibuangPada ? <StatusBadge tone={menunggu.has(n.fakturId) ? "warn" : "neu"} wrap>{labelBuang(n)}</StatusBadge>
                        : <LabelHasil h={n.hasil} hariIni={hariIni || mendatang} /> },
                    { key: "kembali", header: "Nota kembali", secondary: true, cell: (n) => n.dibuangPada || mendatang ? KOSONG : n.kembaliPada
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
                    <ResponsiveTable<NotaForm> key={f.formId} title={`${namaSaja(f.salesName)} (${f.salesCode})`} count={a.length} columns={kolom} rows={f.nota}
                        rowKey={(n) => String(n.fakturId)}
                        actions={<div className="flex flex-wrap items-end gap-2">
                            <span className="fi-small fi-tnum">Sisa {rupiah(total(a, (n) => Number(n.sisa)))} · tertagih {rupiah(total(a, tertagih))} · disusun {waktuWita(f.dibuatPada)}{f.lain > 0 ? ` · ${f.lain} nota lain di luar pilihan ini` : ""}</span>
                            {data.bolehUbah && !mendatang && pembagianTerbaca && a.some((n) => !n.kembaliPada) && <Button variant="tertiary" busy={sibuk === `ks${f.formId}`}
                                onClick={() => void kirim(`ks${f.formId}`, { formId: f.formId, aksi: "kembali_semua", fakturIds: a.filter((n) => !n.kembaliPada).map((n) => n.fakturId) })}>Tandai semua kembali</Button>}
                            {bisaUbah && <Button variant="tertiary" busy={sibuk === `l${f.formId}`}
                                onClick={() => void kirim(`l${f.formId}`, { formId: f.formId, aksi: "lengkapi" })}>Lengkapi dari rute</Button>}
                            <Button icon={<Printer className="fi-icon" aria-hidden />} disabled={a.length === 0} busy={sibuk === "pdf-" + f.formId} onClick={() => void unduh(f)}>Unduh PDF A4</Button>
                        </div>}
                        mobileItem={(n) => <ListItem title={n.custName ?? n.custCode} doc={n.nomor} amount={rupiah(Number(n.sisa))}
                            badge={n.dibuangPada ? <StatusBadge tone={menunggu.has(n.fakturId) ? "warn" : "neu"} wrap>{n.dibuangOleh === DIBUANG_REBUTAN ? labelBuang(n) : "Dibuang"}</StatusBadge> : <LabelHasil h={n.hasil} hariIni={hariIni || mendatang} />}
                            meta={<>{n.principle}{n.kembaliPada ? ` · nota kembali ${waktuWita(n.kembaliPada)}` : ""}{n.sisaSekarang === 0 ? " · lunas di Accurate" : ""}</>} />}
                        empty={f.lain > 0 ? { title: "Tidak ada nota di pilihan ini", message: `${f.lain} nota di form salesman ini dipegang Incaso lain. Pilih Semua Incaso untuk melihatnya.` }
                            : { title: "Tidak ada nota belum lunas", message: "Toko rute salesman ini tidak punya nota belum lunas saat form disusun." }} />
                );
            })}
            {bisaUbah && tujuan.length > 0 && (
                <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
                    e.preventDefault();
                    const formId = tujuan.some((f) => String(f.formId) === tambahKe) ? Number(tambahKe) : tujuan[0].formId, nomor = nomorBaru.trim();
                    if (nomor) void kirim("tambah", { formId, aksi: "tambah", nomor }).then((ok) => { if (ok) { setNomorBaru(""); setDitambah(nomor.toUpperCase()); } });
                }}>
                    <FormField label="Tambah nota ke form">
                        {(a) => <select {...a} className="fi-input" value={tujuan.some((f) => String(f.formId) === tambahKe) ? tambahKe : String(tujuan[0].formId)} onChange={(e) => setTambahKe(e.target.value)}>
                            {tujuan.map((f) => <option key={f.formId} value={f.formId}>{f.salesName} ({f.salesCode})</option>)}
                        </select>}
                    </FormField>
                    <FormField label="Nomor nota">
                        {(a) => <input {...a} className="fi-input fi-mono" placeholder="INV/…" value={nomorBaru} onChange={(e) => setNomorBaru(e.target.value)} />}
                    </FormField>
                    <Button type="submit" busy={sibuk === "tambah"} disabled={!nomorBaru.trim()} disabledReason="Isi nomor nota">Tambah</Button>
                    <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Muat ulang</Button>
                </form>
            )}
        </div>
    );
}
