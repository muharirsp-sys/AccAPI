/*
 * Tujuan: Layar petugas pengiriman (owner Q174-Q190). Tiap bagian menjawab satu pekerjaan: perjalanan mana yang belum selesai, nota mana yang harus diurus, serah terima apa yang menunggu.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/pengiriman, ./{bersama,FormJalan,Kendaraan,Serah}, components/fiori. Main Functions: Pengiriman (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button, ErrorState, ListItem, MessageStrip, ResponsiveTable, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { IZIN_COD, IZIN_KIRIM, IZIN_NOTA_INCASO } from "@/lib/pengiriman/aturan";
import type { PerjalananRingkas, TindakLanjut } from "@/lib/pengiriman/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { angka, bacaKirim, BarangKurang, BarisPonsel, alasanTeks, LencanaHasil, LencanaJalan, rp, tindakKirim } from "./bersama";
import { FormJalan } from "./FormJalan";
import Kendaraan from "./Kendaraan";
import Serah from "./Serah";

const BAGIAN = { perjalanan: "Perjalanan", tindak: "Tindak lanjut", serah: "Nota dan uang", kendaraan: "Kendaraan" } as const;
type Bagian = keyof typeof BAGIAN;
type Data = { izin: string[]; hariIni: string; perjalanan: PerjalananRingkas[] };
const muat = () => bacaKirim<Data>("");

export default function Pengiriman({ awal }: { awal: string }) {
    const [load, ulang] = useLoad(muat), [kabar, setKabar] = useState(""), [susun, setSusun] = useState(false), router = useRouter(), d = load.data;
    const punya = (...k: string[]) => k.some((x) => d?.izin.includes(x)), petugas = punya(IZIN_KIRIM.lihat, IZIN_KIRIM.atur, IZIN_KIRIM.gudang), atur = punya(IZIN_KIRIM.atur);
    const boleh = (Object.keys(BAGIAN) as Bagian[]).filter((b) => (b === "serah" ? true : b === "kendaraan" ? atur : petugas));
    const [pilih, setPilih] = useState(awal as Bagian), bagian = boleh.includes(pilih) ? pilih : boleh[0];
    const pindah = (b: Bagian) => { setPilih(b); setKabar(""); window.history.replaceState(null, "", `/pengiriman?bagian=${b}`); };
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Gudang</span></li><li><span aria-current="page">Pengiriman</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Pengiriman</h1>{atur && <Button variant="primary" icon={<Plus className="fi-icon" aria-hidden />} onClick={() => setSusun(true)}>Susun perjalanan</Button>}</div>
            <p>Dari faktur Accurate sampai barang, nota asli, dan uangnya kembali ke kantor.</p>
            {d && boleh.length > 1 && <div className="fi-segs" role="group" aria-label="Bagian">{boleh.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => pindah(b)}>{BAGIAN[b]}</button>)}</div>}
        </header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Pengiriman belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat pengiriman" />}</div>;
    const berubah = (teks: string) => { setKabar(teks); ulang(); };
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {bagian === "perjalanan" && <Perjalanan rows={d.perjalanan} hariIni={d.hariIni} atur={atur} onSusun={() => setSusun(true)} />}
            {bagian === "tindak" && <Tindak atur={atur} onKabar={setKabar} />}
            {bagian === "serah" && <Serah kasir={punya(IZIN_COD)} incaso={punya(IZIN_NOTA_INCASO)} petugas={petugas} onKabar={setKabar} />}
            {bagian === "kendaraan" && <Kendaraan onKabar={setKabar} />}
            {susun && <FormJalan hariIni={d.hariIni} onTutup={() => setSusun(false)} onJadi={(id) => router.push(`/pengiriman/${id}`)} onKendaraan={() => { setSusun(false); pindah("kendaraan"); berubah(""); }} />}
        </div>
    );
}

function Perjalanan({ rows, hariIni, atur, onSusun }: { rows: PerjalananRingkas[]; hariIni: string; atur: boolean; onSusun: () => void }) {
    const jalan = rows.filter((r) => r.status !== "ditutup"), selesai = rows.filter((r) => r.status === "ditutup");
    const hasil = (r: PerjalananRingkas) => (r.status === "disusun" ? `${angka(r.nota)} nota${r.srb ? `, ${r.srb} SRB` : ""}` : [`${angka(r.diterima + r.sebagian + r.gagal)} dari ${angka(r.nota)} nota ada hasil`, r.sebagian && `${r.sebagian} sebagian`, r.gagal && `${r.gagal} gagal`].filter(Boolean).join(", "));
    const tanda = (r: PerjalananRingkas) => (r.lewatBatas > 0 ? <StatusBadge tone="neg">{`${r.lewatBatas} nota lewat batas kirim`}</StatusBadge> : r.pengecualian ? <StatusBadge tone="warn">Ditutup dengan pengecualian</StatusBadge> : null);
    const tabel = (title: string, isi: PerjalananRingkas[], kosong: { title: string; message?: string; action?: React.ReactNode }) => (
        <ResponsiveTable<PerjalananRingkas> title={title} count={isi.length} rows={isi} rowKey={(r) => String(r.id)} empty={kosong}
            columns={[{ key: "tanggal", header: "Tanggal kirim", cell: (r) => <><Link href={`/pengiriman/${r.id}`}>{r.tanggal === hariIni ? "Hari ini" : tanggalPendek(r.tanggal)}</Link><span className="fi-codes">Perjalanan {r.id}</span></> },
                { key: "driver", header: "Driver", cell: (r) => <>{r.driver}<span className="fi-codes">{r.plat}</span></> }, { key: "area", header: "Area", secondary: true, cell: (r) => r.area.join(", ") || "Belum ada" },
                { key: "hasil", header: "Hasil", cell: (r) => <>{hasil(r)}{tanda(r) && <span style={{ display: "block", marginTop: 4 }}>{tanda(r)}</span>}</> }, { key: "status", header: "Status", cell: (r) => <LencanaJalan s={r.status} /> },
                { key: "nilai", header: "Nilai faktur", align: "end", cell: (r) => <span className="fi-tnum">{rp(r.nilai)}</span> }]}
            mobileItem={(r) => <ListItem href={`/pengiriman/${r.id}`} doc={`Perjalanan ${r.id}`} amount={rp(r.nilai)} title={`${r.driver}, ${r.tanggal === hariIni ? "hari ini" : tanggalPendek(r.tanggal)}`} meta={hasil(r)} badge={tanda(r) ?? <LencanaJalan s={r.status} />} />} />
    );
    return (
        <>
            {tabel("Belum selesai", jalan, { title: "Tidak ada perjalanan yang berjalan", message: atur ? "Susun perjalanan untuk memilih kendaraan, driver, dan fakturnya." : "Perjalanan muncul di sini sesudah disusun petugas distribusi.", action: atur ? <Button onClick={onSusun}>Susun perjalanan</Button> : undefined })}
            {selesai.length > 0 && tabel("Selesai, 7 hari terakhir", selesai, { title: "" })}
        </>
    );
}

/** Q183, Q184: nota yang tidak diterima utuh, sampai dikirim ulang atau dinyatakan selesai diurus. */
function Tindak({ atur, onKabar }: { atur: boolean; onKabar: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKirim<{ tindak: TindakLanjut[] }>("?bagian=tindak", "Daftar tindak lanjut gagal dimuat."), []));
    const [pilih, setPilih] = useState<TindakLanjut | null>(null), [catatan, setCatatan] = useState(""), rows = load.data?.tindak;
    if (!rows) return <Tunggu load={load} ulang={ulang} label="Tindak lanjut" />;
    const aksi = (r: TindakLanjut) => atur && <Button onClick={() => { setPilih(r); setCatatan(""); }} aria-label={`Tandai selesai diurus ${r.nomor}`}>Sudah diurus</Button>;
    const sebab = (r: TindakLanjut) => <>{r.hasil === "gagal" ? alasanTeks(r.alasan) : null}{r.catatan && <span className="fi-small" style={{ display: "block" }}>{r.catatan}</span>}<BarangKurang barang={r.barang} /></>;
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Tindak lanjut" />
            <MessageStrip tone="info">Nota gagal kirim bisa dimuat lagi: buka perjalanan yang sedang disusun, lalu pilih Gagal kirim di daftar fakturnya. Kekurangan barang dibetulkan orang di Accurate lewat retur atau faktur pengganti.</MessageStrip>
            <ResponsiveTable<TindakLanjut> title="Perlu diurus" count={rows.length} rows={rows} rowKey={(r) => String(r.id)} empty={{ title: "Tidak ada nota yang perlu diurus", message: "Nota yang diterima sebagian atau gagal kirim akan muncul di sini." }}
                columns={[{ key: "toko", header: "Toko", cell: (r) => <>{r.toko}<span className="fi-codes">{r.customerNo}{r.area ? `, ${r.area}` : ""}</span></> }, { key: "nota", header: "Nota", cell: (r) => <><Link href={`/pengiriman/${r.perjalananId}`}>{r.nomor}</Link><span className="fi-codes">{r.divisi}, {rp(r.nilai)}</span></> },
                    { key: "hasil", header: "Yang terjadi", cell: (r) => <><LencanaHasil h={r.hasil} /> {sebab(r)}</> }, { key: "driver", header: "Driver", secondary: true, cell: (r) => r.driver }, { key: "aksi", header: "Tindakan", align: "end", cell: aksi }]}
                mobileItem={(r) => <BarisPonsel doc={r.nomor} amount={rp(r.nilai)} title={r.toko} meta={<>{r.driver}. {sebab(r)}</>} badge={<LencanaHasil h={r.hasil} />} aksi={aksi(r)} />} />
            <ConfirmDialog open={pilih !== null} onClose={() => setPilih(null)} title={`Tandai ${pilih?.nomor ?? ""} sudah diurus?`} description="Nota ini hilang dari daftar tindak lanjut. Isian hasil kirimnya tidak berubah." confirmLabel="Tandai sudah diurus"
                confirmDisabled={catatan.trim().length < 10 ? "Tulis apa yang sudah dilakukan (minimal 10 huruf)" : undefined}
                onConfirm={async () => { if (!pilih) return; await tindakKirim("tindak", { id: pilih.id, catatan }); onKabar(`${pilih.nomor} ditandai sudah diurus.`); setPilih(null); ulang(); }}>
                <FormField label="Yang sudah dilakukan" required help="Misalnya nomor retur atau faktur pengganti di Accurate.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            </ConfirmDialog>
        </>
    );
}
